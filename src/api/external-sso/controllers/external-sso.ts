import { randomBytes } from 'crypto';
import {
    createCode,
    getExternalSite,
    isProviderAvatarUrl,
    isPublicName,
    cleanLinkEmail,
    cleanNickname,
    linkUsername,
    readCode,
    toExternalUser,
    usersQuery,
    verifySignature,
} from '../../../utils/externalSso';
import {
    cleanClientId,
    cleanInviteRef,
    cleanInviterName,
    inviteLimits,
    inviteLink,
    inviteText,
    isInvitablePhone,
    maskPhone,
    phoneKey,
    releaseInvite,
    reserveInvite,
    type InviteDenied,
    type InviteState,
} from '../../../utils/externalInvite';
import {
    cleanCount,
    cleanHours,
    cleanHubUserId,
    draftLink,
    draftWarningLimits,
    aiReadyText, postFeeText, draftWarningText,
    releaseDraftWarning,
    reserveDraftWarning,
    type DraftWarningDenied,
} from '../../../utils/externalDraftWarning';
import { sendNotice } from '../../../utils/phoneNotice';
import { sendSms, smsEnabled, smsProviderName, toMobileE164 } from '../../../utils/sms';

declare const strapi: any;

const USER = 'plugin::users-permissions.user';
const USED_CODES_KEY = 'external-sso-used-codes';
const USED_CODES_LOCK_ID = 7_243_002; // מזהה נעילה ייעודי ל-pg_advisory_xact_lock
const INVITES_KEY = 'external-sso-invites';
const INVITES_LOCK_ID = 7_243_003;
const DRAFT_WARNINGS_KEY = 'external-sso-draft-warnings';
const DRAFT_WARNINGS_LOCK_ID = 7_243_004;
const LOCK_TRIES = 5;
const LOCK_RETRY_MS = 100;
const BUSY = Symbol('busy');

/** כמה מחכים לספק ה-SMS. חייב להיות קצר מהזמן שהאתר החיצוני מחכה לתשובה (20 שניות). */
const smsTimeoutMs = (): number => {
    const n = Math.trunc(Number(process.env.EXTERNAL_INVITE_SMS_TIMEOUT_MS));
    return Number.isFinite(n) && n >= 100 && n <= 15_000 ? n : 12_000;
};

const secret = (): string => String(strapi.config.get('plugin::users-permissions.jwtSecret') ?? '');
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** בקשה חתומה מאתר מוכר → { site, key, data }, אחרת null */
function signedRequest(ctx: any, action: string) {
    const key = ctx.request.headers['x-ext-site'];
    const site = getExternalSite(key);
    const payload = (ctx.request.body as any)?.payload;
    if (!site || !verifySignature(site.publicKey, ctx.request.headers['x-ext-timestamp'], ctx.request.headers['x-ext-signature'], action, payload)) {
        return null;
    }
    try {
        return { key: String(key), site, data: JSON.parse(payload) };
    } catch {
        return null;
    }
}

/**
 * מריץ את fn כשרק אחד משני מופעי ה-Strapi מחזיק את הנעילה.
 * הטרנזקציה היא של Strapi (strapi.db.transaction), ולכן הקריאות למאגר בתוך fn רצות על אותו חיבור:
 * בקשה שמחכה לנעילה מחזיקה חיבור אחד בלבד, ומי שמחזיק בנעילה לא צריך חיבור נוסף כדי לסיים.
 * (עם טרנזקציה גולמית של knex המאגר ביקש חיבור שני, ועשר בקשות במקביל רוקנו את בריכת החיבורים
 * ותקעו את כל השרת עד ה-timeout.)
 * wait=false: לא מחכים לנעילה יותר מחצי שנייה; מוחזר BUSY.
 */
async function underLock<T>(lockId: number, wait: boolean, fn: () => Promise<T>): Promise<T | typeof BUSY> {
    if (process.env.DATABASE_CLIENT !== 'postgres') return fn();
    return strapi.db.transaction(async ({ trx }: any) => {
        if (wait) {
            await trx.raw('SELECT pg_advisory_xact_lock(?)', [lockId]);
            return fn();
        }
        for (let i = 0; i < LOCK_TRIES; i++) {
            const res = await trx.raw('SELECT pg_try_advisory_xact_lock(?) AS locked', [lockId]);
            if (res?.rows?.[0]?.locked === true) return fn();
            if (i < LOCK_TRIES - 1) await sleep(LOCK_RETRY_MS);
        }
        return BUSY;
    });
}

/** מסמן קוד כמנוצל; false אם כבר נוצל. תחת נעילה - יש שני מופעי Strapi. */
async function useOnce(jti: string, exp: number): Promise<boolean> {
    const used = await underLock(USED_CODES_LOCK_ID, true, async () => {
        const store = strapi.store({ type: 'plugin', name: 'users-permissions' });
        const codes = ((await store.get({ key: USED_CODES_KEY })) ?? {}) as Record<string, number>;
        const now = Math.floor(Date.now() / 1000);
        for (const [id, until] of Object.entries(codes)) if (until < now) delete codes[id];
        if (codes[jti]) return false;
        codes[jti] = exp;
        await store.set({ key: USED_CODES_KEY, value: codes });
        return true;
    });
    return used === true;
}

/**
 * קורא מצב שמור (הזמנות / אזהרות טיוטה) ומריץ עליו את fn; אם fn החזיר state - שומר אותו. תחת נעילה שלא מחכים לה:
 * פרץ של בקשות במקביל מקבל BUSY ולא תופס חיבורים.
 */
async function withStoredState<T, S>(key: string, lockId: number, fn: (raw: unknown) => { value: T; state?: S }): Promise<T | typeof BUSY> {
    return underLock(lockId, false, async () => {
        const store = strapi.store({ type: 'plugin', name: 'users-permissions' });
        const out = fn(await store.get({ key }));
        if (out.state) await store.set({ key, value: out.state });
        return out.value;
    });
}

const withInviteState = <T>(fn: (raw: unknown) => { value: T; state?: InviteState }) => withStoredState(INVITES_KEY, INVITES_LOCK_ID, fn);

/**
 * שולח SMS ומחכה לספק זמן מוגבל. אחרי זה השליחה ממשיכה ברקע ('timeout'), ולכן מי שקורא לא משחרר את המכסה:
 * ייתכן שה-SMS עוד ייצא.
 */
async function sendSmsWithTimeout(to: string, text: string, send: (to: string, text: string) => Promise<unknown> = sendSms): Promise<'sent' | 'off' | 'timeout' | Error> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sending = send(to, text).then(
        (via) => (via === 'off' ? 'off' as const : 'sent' as const),
        (e: unknown) => (e instanceof Error ? e : new Error(String(e))),
    );
    const outcome = await Promise.race([
        sending,
        new Promise<'timeout'>((resolve) => { timer = setTimeout(() => resolve('timeout'), smsTimeoutMs()); }),
    ]);
    clearTimeout(timer);
    return outcome;
}

/** הנייד של משתמש ביוצאים לחירות (E.164), אם יש לו נייד ישראלי והוא לא חסום. בלי נייד בפרופיל: הנייד שלו ברשימת אדמיני הרשת */
async function hubUserPhone(id: number): Promise<string | null> {
    if (!id) return null;
    const user = await strapi.db.query(USER).findOne({ where: { id }, select: ['phone', 'email', 'blocked'] });
    if (!user || user.blocked) return null;
    const own = toMobileE164(user.phone);
    const email = String(user.email ?? '').trim().toLowerCase();
    if (own || !email) return own;
    const admins = (await strapi.store({ type: 'plugin', name: 'users-permissions' }).get({ key: 'gofreeil-site-admins' })) ?? {};
    for (const a of Object.values(admins) as any[]) {
        const to = String(a?.adminEmail ?? '').trim().toLowerCase() === email ? toMobileE164(a?.phone) : null;
        if (to) return to;
    }
    return null;
}

/** owner-report: לכל היותר 4 הודעות בשעה (זיכרון-תהליך; עם שני מופעים עד 8). */
const ownerReportTimes: number[] = [];

export default {
    /**
     * POST /api/external-sso/owner-report { text } - דוח קצר מאתר ברשת (למשל סיכום צופים של שידור ב-TV) ב-SMS
     * למנהל-העל של הרשת בלבד (app_role super_admin, לכל היותר 3 נמענים). הטקסט חופשי (עד 600 תווים), אבל הנמען
     * נקבע כאן ולא באתר, ולכן חתימה של אתר לא מאפשרת לשלוח הודעה למישהו אחר. 4 בשעה.
     */
    async ownerReport(ctx: any) {
        const req = signedRequest(ctx, 'owner-report');
        if (!req) return ctx.unauthorized('bad signature');
        if (req.data?.check === true) {
            ctx.body = { ok: true, enabled: smsEnabled(), provider: smsProviderName() };
            return;
        }
        if (!smsEnabled()) {
            ctx.body = { ok: false, error: 'unavailable' };
            return;
        }
        const text = typeof req.data?.text === 'string' ? req.data.text.trim().slice(0, 600) : '';
        if (!text) return ctx.badRequest('text required');
        const now = Date.now();
        while (ownerReportTimes.length && now - ownerReportTimes[0] > 3_600_000) ownerReportTimes.shift();
        if (ownerReportTimes.length >= 4) {
            ctx.body = { ok: false, error: 'rate_limited' };
            return;
        }
        ownerReportTimes.push(now);
        const rows = await strapi.db.query(USER).findMany({
            where: { app_role: 'super_admin', blocked: false }, select: ['id', 'phone'], limit: 3,
        });
        let sent = 0;
        for (const u of rows as { id: number; phone?: string | null }[]) {
            const to = toMobileE164(u.phone ?? '');
            if (!to) continue;
            try {
                if (await sendNotice(to, text) !== 'off') sent++;
            } catch (e) {
                strapi.log.error(`[external-owner-report:${req.key}] user ${u.id} failed: ${e instanceof Error ? e.message : e}`);
            }
        }
        strapi.log.info(`[external-owner-report:${req.key}] ${text.length} chars, sent to ${sent} of ${rows.length}`);
        ctx.body = sent ? { ok: true, sent } : { ok: false, error: 'no_phone' };
    },

    /**
     * POST /api/external-sso/invite { phone, inviterId, inviter, client, ref } - משתמש באתר החיצוני מזמין חבר ב-SMS.
     * ה-SMS יוצא מכאן (utils/sms.ts); הטקסט והקישור קבועים, מהאתר מגיעים רק שם המזמין (מנוקה) וקוד ההזמנה שמצורף לקישור.
     * תוצאה עסקית חוזרת תמיד ב-200: { ok } או { ok: false, error }. { check: true } רק מדווח אם השליחה זמינה.
     */
    async invite(ctx: any) {
        const req = signedRequest(ctx, 'invite');
        if (!req) return ctx.unauthorized('bad signature');
        const invite = req.site.invite;
        const enabled = !!invite && process.env.EXTERNAL_INVITE_ENABLED !== 'false' && smsEnabled() && !!secret();
        if (req.data?.check === true) {
            ctx.body = { ok: true, enabled, provider: smsProviderName() };
            return;
        }
        if (!enabled) {
            ctx.body = { ok: false, error: 'unavailable' };
            return;
        }
        const to = toMobileE164(typeof req.data?.phone === 'string' ? req.data.phone : '');
        if (!isInvitablePhone(to)) {
            ctx.body = { ok: false, error: 'invalid_phone' };
            return;
        }
        const inviterId = Number(req.data?.inviterId);
        if (!Number.isInteger(inviterId) || inviterId <= 0) return ctx.badRequest('bad inviter');

        const client = cleanClientId(req.data?.client);
        const key = { phone: phoneKey(secret(), to), inviter: `${req.key}:u:${inviterId}`, client: client ? `${req.key}:c:${client}` : '' };
        const tag = `[external-invite:${req.key}] user ${inviterId} → ${maskPhone(to)}`;
        const limits = inviteLimits();
        const at = Date.now();
        const denied = await withInviteState<InviteDenied | null>((raw) => {
            const r = reserveInvite(raw, key, at, limits);
            return { value: 'error' in r ? r.error : null, state: r.changed ? r.state : undefined };
        });
        if (denied) {
            const error = denied === BUSY ? 'busy' : denied;
            strapi.log.warn(`${tag}: לא נשלח (${error})`);
            ctx.body = { ok: false, error };
            return;
        }

        // ref: קוד ההזמנה של האתר (מי שנרשם דרך הקישור מחובר שם למזמין); רק הצורה שלו נבדקת כאן
        const link = inviteLink(invite.url, cleanInviteRef(req.data?.ref));
        // מחכים לספק זמן מוגבל. אחרי זה השליחה ממשיכה ברקע, ולכן הרישום נשאר: ייתכן שה-SMS עוד ייצא.
        const outcome = await sendSmsWithTimeout(to, inviteText(invite.name, cleanInviterName(req.data?.inviter), link));
        if (outcome === 'timeout') {
            strapi.log.warn(`${tag}: אין תשובה מספק ה-SMS אחרי ${smsTimeoutMs() / 1000} שניות`);
            ctx.body = { ok: false, error: 'sms_pending' };
            return;
        }
        if (outcome !== 'sent') {
            strapi.log.error(`${tag}: שליחה נכשלה: ${outcome instanceof Error ? outcome.message : outcome}`);
            // מחזירים את מכסת השליחות (הניסיון נשאר רשום), כדי שאפשר יהיה לנסות שוב
            await withInviteState((raw) => ({ value: null, state: releaseInvite(raw, key, at, Date.now(), limits) })).catch(() => undefined);
            ctx.body = { ok: false, error: 'sms_failed' };
            return;
        }
        strapi.log.info(`${tag}: נשלח via ${smsProviderName()}`);
        ctx.body = { ok: true };
    },

    /**
     * POST /api/external-sso/draft-warning { hubUserId?, phone?, count, hours, path } - האתר עומד למחוק טיוטות של משתמש
     * (ב-TV: הקובץ הקודם של סרטון שנערך, אחרי שבוע), וה-SMS מזהיר אותו מראש, עם קישור לטיוטות באתר.
     * הטקסט קבוע (utils/externalDraftWarning.ts). הנייד: של המשתמש ביוצאים לחירות, ואם אין - phone שהאתר שלח.
     * תוצאה עסקית חוזרת תמיד ב-200: { ok } או { ok: false, error }. { check: true } רק מדווח אם השליחה זמינה.
     */
    async draftWarning(ctx: any) {
        const req = signedRequest(ctx, 'draft-warning');
        if (!req) return ctx.unauthorized('bad signature');
        const site = req.site.invite; // שם האתר וכתובתו, כמו בהזמנות
        const enabled = !!site && process.env.EXTERNAL_DRAFT_WARNING_ENABLED !== 'false' && smsEnabled() && !!secret();
        if (req.data?.check === true) {
            ctx.body = { ok: true, enabled, provider: smsProviderName() };
            return;
        }
        if (!enabled) {
            ctx.body = { ok: false, error: 'unavailable' };
            return;
        }
        const count = cleanCount(req.data?.count);
        const hours = cleanHours(req.data?.hours);
        const link = draftLink(site.url, req.data?.path);
        if (!count || !hours || !link) return ctx.badRequest('bad draft warning');

        const hubId = cleanHubUserId(req.data?.hubUserId);
        let to = await hubUserPhone(hubId);
        if (!to) to = toMobileE164(typeof req.data?.phone === 'string' ? req.data.phone : '');
        if (!isInvitablePhone(to)) {
            ctx.body = { ok: false, error: 'no_phone' };
            return;
        }
        const key = phoneKey(secret(), to);
        const tag = `[external-draft-warning:${req.key}] ${hubId ? `hub user ${hubId}` : 'site phone'} → ${maskPhone(to)}`;
        const at = Date.now();
        const denied = await withStoredState<DraftWarningDenied | null, unknown>(DRAFT_WARNINGS_KEY, DRAFT_WARNINGS_LOCK_ID, (raw) => {
            const r = reserveDraftWarning(raw, key, at, draftWarningLimits());
            return 'error' in r ? { value: r.error } : { value: null, state: r.state };
        });
        if (denied) {
            const error = denied === BUSY ? 'busy' : denied;
            strapi.log.warn(`${tag}: לא נשלח (${error})`);
            ctx.body = { ok: false, error };
            return;
        }
        const outcome = await sendSmsWithTimeout(to, req.data?.kind === 'ai-ready'
            ? aiReadyText(site.name, link)
            : req.data?.kind === 'post-fee' || req.data?.kind === 'post-pay' || req.data?.kind === 'post-lead'
            ? postFeeText(site.name, req.data.kind, count, link)
            : draftWarningText(site.name, count, hours, link, req.data?.kind === 'publish'), sendNotice);
        if (outcome === 'off') {
            strapi.log.info(`${tag}: כיבה התראות ו-SMS בפרופיל`);
            // לאתר זה כמו "אין נייד": לא מנסים שוב, והפעמון והמייל שלו יוצאים כרגיל
            ctx.body = { ok: false, error: 'no_phone' };
            return;
        }
        if (outcome === 'timeout') {
            strapi.log.warn(`${tag}: אין תשובה מספק ה-SMS אחרי ${smsTimeoutMs() / 1000} שניות`);
            ctx.body = { ok: false, error: 'sms_pending' };
            return;
        }
        if (outcome !== 'sent') {
            strapi.log.error(`${tag}: שליחה נכשלה: ${outcome.message}`);
            await withStoredState(DRAFT_WARNINGS_KEY, DRAFT_WARNINGS_LOCK_ID, (raw) => ({ value: null, state: releaseDraftWarning(raw, key, at, Date.now()) })).catch(() => undefined);
            ctx.body = { ok: false, error: 'sms_failed' };
            return;
        }
        strapi.log.info(`${tag}: נשלח via ${smsProviderName()} (${count} טיוטות, בעוד ${hours} שעות)`);
        ctx.body = { ok: true };
    },

    /**
     * POST /api/external-sso/link { email, name?, create? } - הכיוון ההפוך ל-users: נרשם באתר החיצוני (אימייל שאומת שם)
     * ← המשתמש שלו ביוצאים לחירות. create: אין כזה - נפתח לו חשבון. מחזיר { ok, id, created } או { ok: false, error }.
     * לא מחזיר פרטים על המשתמש, והמזהה לא מכניס לשום חשבון: האתר משתמש בו לפנייה אליו (SMS) בלבד.
     */
    async link(ctx: any) {
        const req = signedRequest(ctx, 'link');
        if (!req) return ctx.unauthorized('bad signature');
        const email = cleanLinkEmail(req.data?.email);
        if (!email) return ctx.badRequest('bad email');
        // $eqi הוא LIKE (הקו התחתון הוא תו כללי), ולכן משווים שוב במדויק
        const rows = await strapi.db.query(USER).findMany({ where: { email: { $eqi: email } }, orderBy: { createdAt: 'asc' }, limit: 20, select: ['id', 'email', 'blocked'] });
        const same = (rows as any[]).filter((u) => String(u.email ?? '').trim().toLowerCase() === email);
        if (same.length) {
            const user = same.find((u) => !u.blocked);
            ctx.body = user ? { ok: true, id: user.id, created: false } : { ok: false, error: 'blocked' };
            return;
        }
        if (req.data?.create !== true) {
            ctx.body = { ok: false, error: 'not_found' };
            return;
        }
        const role = await strapi.db.query('plugin::users-permissions.role').findOne({ where: { type: 'authenticated' } });
        const name = cleanNickname(req.data?.name);
        const user = await strapi.plugin('users-permissions').service('user').add({
            username: linkUsername(email),
            email,
            password: randomBytes(24).toString('hex'),
            provider: 'local',
            confirmed: true,
            blocked: false,
            role: role?.id,
            nickname: name.ok && isPublicName(name.value) ? name.value : null,
            app_role: 'user',
            registered_site: req.key,
        });
        strapi.log.info(`[external-link:${req.key}] created hub user ${user.id}`);
        ctx.body = { ok: true, id: user.id, created: true };
    },

    /** POST /api/external-sso/users - דף נרשמים לפתיחת חשבונות באתר החיצוני */
    async users(ctx: any) {
        const req = signedRequest(ctx, 'users');
        if (!req) return ctx.unauthorized('bad signature');
        const query = usersQuery(req.data);
        if (!query) return ctx.badRequest('bad query');
        const rows = await strapi.db.query(USER).findMany({
            where: query.where,
            orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
            limit: query.limit,
            select: ['id', 'email', 'username', 'nickname', 'avatar_url', 'createdAt', 'updatedAt'],
        });
        ctx.body = { users: rows.map(toExternalUser), hasMore: rows.length === query.limit };
    },

    /** POST /api/external-sso/exchange - קוד חד-פעמי → פרטי המשתמש */
    async exchange(ctx: any) {
        const req = signedRequest(ctx, 'exchange');
        if (!req) return ctx.unauthorized('bad signature');
        const data = readCode(secret(), req.data?.code);
        if (!data || data.site !== req.key || data.redirectUri !== req.data?.redirectUri) {
            return ctx.badRequest('bad or expired code');
        }
        if (!(await useOnce(data.jti, data.exp))) return ctx.badRequest('code already used');
        const user = await strapi.db.query(USER).findOne({ where: { id: data.userId } });
        if (!user || user.blocked || !user.confirmed) return ctx.forbidden('user not allowed');
        ctx.body = { user: toExternalUser(user) };
    },

    /** POST /api/external-sso/code { client, redirectUri } - קוד כניסה למשתמש המחובר */
    async code(ctx: any) {
        const user = ctx.state?.user;
        if (!user) return ctx.unauthorized('login required');
        if (user.blocked) return ctx.forbidden('user blocked');
        const body = (ctx.request.body ?? {}) as { client?: unknown; redirectUri?: unknown };
        const site = getExternalSite(body.client);
        if (!site || typeof body.redirectUri !== 'string' || !site.redirects.includes(body.redirectUri)) {
            return ctx.badRequest('unknown client or redirect address');
        }
        ctx.body = {
            code: createCode(secret(), { userId: user.id, site: String(body.client), redirectUri: body.redirectUri }),
            redirectUri: body.redirectUri,
        };
    },

    /**
     * POST /api/external-sso/my-profile { avatarUrl?, name? } - בסוף הרשמה עם Google/Facebook האתר
     * שומר את התמונה והשם על רשומת המשתמש. ממלא רק שדות ריקים; לעולם לא דורס.
     */
    async myProfile(ctx: any) {
        const authed = ctx.state?.user;
        if (!authed) return ctx.unauthorized('login required');
        const user = await strapi.db.query(USER).findOne({ where: { id: authed.id } });
        if (!user) return ctx.notFound('user not found');
        const body = (ctx.request.body ?? {}) as { avatarUrl?: unknown; name?: unknown };
        const data: Record<string, string> = {};
        if (!user.avatar_url && isProviderAvatarUrl(body.avatarUrl)) data.avatar_url = body.avatarUrl;
        if (!user.nickname && isPublicName(body.name)) data.nickname = body.name.trim().slice(0, 60);
        const saved = Object.keys(data); // לפני העדכון: Strapi מוסיף updatedAt לאותו אובייקט
        if (saved.length) await strapi.db.query(USER).update({ where: { id: user.id }, data });
        ctx.body = { ok: true, saved };
    },

    /**
     * POST /api/external-sso/my-nickname { nickname } - המשתמש המחובר קובע את הכינוי שלו (השם שמוצג
     * לאחרים בכל אתרי הרשת). ריק = מחיקת הכינוי. רק השדה הזה; עד 60 תווים (ארוך יותר נחתך ומדווח).
     * כינוי עם אימייל או מספר טלפון נדחה (400, reason), כי הוא ציבורי.
     */
    async myNickname(ctx: any) {
        const authed = ctx.state?.user;
        if (!authed) return ctx.unauthorized('login required');
        const body = (ctx.request.body ?? {}) as { nickname?: unknown };
        const r = cleanNickname(body.nickname);
        if (!('value' in r)) {
            ctx.status = 400;
            ctx.body = { ok: false, reason: r.reason };
            return;
        }
        await strapi.db.query(USER).update({ where: { id: authed.id }, data: { nickname: r.value || null } });
        ctx.body = { ok: true, nickname: r.value, truncated: r.truncated };
    },
};
