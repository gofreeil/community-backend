import { factories } from '@strapi/strapi';
import { timingSafeEqual } from 'node:crypto';
import { ACCESS_UID, LEAD_UID, accessMatches, journal, normEmail, notifyNewLead } from '../../../utils/pgLeads';

// לידים של קבוצות הרכישה (מחליף את טפסי גוגל).
//  - submit ציבורי: נקרא משרת האתר. אימות קלט קשיח, מפתח אידמפוטנטיות
//    (client_key) כדי ששליחה חוזרת לא תיצור כפילות, ותקרות נגד הצפה.
//  - אדמין (super_admin / purchasing_admin / neighborhood_admin) רואה הכול.
//  - חברת שירות = משתמש רשום שהמייל שלו ב-pg-lead-provider; רואה ומעדכן
//    רק את הלידים של העסקה (והחברה) ששויכו לו.
//  - אין מחיקה. ליד שאינו רלוונטי מסומן בסטטוס.
const STATUSES = ['new', 'contacted', 'in_progress', 'joined', 'not_relevant'] as const;
const ADMIN_ROLES = ['super_admin', 'purchasing_admin', 'neighborhood_admin'];
const MAX_ANSWERS = 30;
const MAX_NOTES = 200;
const PER_PHONE_PER_DAY = 6;
const GLOBAL_PER_HOUR = 600;
const HOUR_MS = 3_600_000;

const isAdmin = (u: any) => !!u && ADMIN_ROLES.includes(u.app_role);
const clean = (v: unknown, max: number) =>
    String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
const who = (u: any) => clean(u?.name ?? u?.username ?? u?.email, 80);

/** נייד ישראלי בלבד, מנורמל ל-05XXXXXXXX. */
function mobile(v: unknown): string | null {
    let d = String(v ?? '').replace(/\D/g, '');
    if (d.startsWith('972')) d = '0' + d.slice(3);
    return /^05\d{8}$/.test(d) ? d : null;
}

function keyOk(got: unknown): boolean {
    const want = process.env.PG_LEAD_INGEST_KEY;
    if (!want) return true; // לא הוגדר מפתח - הנתיב פתוח (עם התקרות שלמטה)
    const a = Buffer.from(String(got ?? ''));
    const b = Buffer.from(want);
    return a.length === b.length && timingSafeEqual(a, b);
}

// זיכרון-תהליך בלבד (שני מופעי Strapi => עד פי שניים). רשת ביטחון נגד הצפה.
let recent: number[] = [];

async function accessRows(user: any): Promise<any[]> {
    const email = normEmail(user?.email);
    if (!email) return [];
    return strapi.db.query(ACCESS_UID as any).findMany({ where: { email }, limit: 100 });
}

async function listProviders() {
    const rows: any[] = await strapi.db.query(ACCESS_UID as any).findMany({ orderBy: { campaign_slug: 'asc' }, limit: 500 });
    return rows.map((r) => ({ id: r.id, email: r.email, name: r.name ?? '', campaign_slug: r.campaign_slug, company: r.company ?? '' }));
}

function view(l: any) {
    return {
        documentId: l.documentId,
        ref: l.ref,
        campaign_slug: l.campaign_slug,
        variant: l.variant ?? '',
        company: l.company ?? '',
        full_name: l.full_name,
        phone: l.phone,
        email: l.email ?? '',
        city: l.city ?? '',
        address: l.address ?? '',
        answers: Array.isArray(l.answers) ? l.answers : [],
        status: l.status ?? 'new',
        notes: Array.isArray(l.notes) ? l.notes : [],
        history: Array.isArray(l.history) ? l.history : [],
        follow_up_at: l.follow_up_at ?? null,
        createdAt: l.createdAt,
        last_activity: l.last_activity ?? l.createdAt,
    };
}

export default factories.createCoreController(LEAD_UID as any, ({ strapi }) => ({
    async submit(ctx) {
        if (!keyOk(ctx.request.headers['x-ingest-key'])) return ctx.forbidden('אין הרשאה');
        const b = (ctx.request.body?.data ?? ctx.request.body ?? {}) as Record<string, unknown>;

        const client_key = String(b.client_key ?? '');
        if (!/^[A-Za-z0-9-]{16,64}$/.test(client_key)) return ctx.badRequest('client_key חסר או שגוי');
        const campaign_slug = String(b.campaign_slug ?? '');
        if (!/^[A-Za-z0-9_-]{1,40}$/.test(campaign_slug)) return ctx.badRequest('עסקה לא מוכרת');
        const full_name = clean(b.full_name, 80);
        if (full_name.length < 2) return ctx.badRequest('נא למלא שם מלא');
        const phone = mobile(b.phone);
        if (!phone) return ctx.badRequest('מספר נייד לא תקין');
        const email = normEmail(b.email).slice(0, 120);
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return ctx.badRequest('כתובת מייל לא תקינה');
        if (b.consent !== true) return ctx.badRequest('נדרש אישור תנאי הפרטיות');

        // שליחה חוזרת של אותו טופס (רשת איטית, ניסיון חוזר) מחזירה את אותה פנייה
        const existing: any = await strapi.db.query(LEAD_UID as any).findOne({ where: { client_key } });
        if (existing) {
            ctx.body = { ok: true, ref: existing.ref, duplicate: true };
            return;
        }

        const now = Date.now();
        recent = recent.filter((t) => now - t < HOUR_MS);
        if (recent.length >= GLOBAL_PER_HOUR) {
            strapi.log.error('[pg-leads] תקרת הלידים לשעה נחצתה - ייתכן שמדובר בהצפה');
            ctx.status = 429;
            ctx.body = { error: { message: 'עומס זמני, נסו שוב בעוד כמה דקות' } };
            return;
        }
        const sameDay = await strapi.db.query(LEAD_UID as any).count({
            where: { phone, createdAt: { $gt: new Date(now - 24 * HOUR_MS).toISOString() } },
        });
        if (sameDay >= PER_PHONE_PER_DAY) {
            ctx.status = 429;
            ctx.body = { error: { message: 'התקבלו כבר כמה פניות מהמספר הזה היום' } };
            return;
        }
        recent.push(now);

        const answers = (Array.isArray(b.answers) ? b.answers : [])
            .slice(0, MAX_ANSWERS)
            .map((a: any) => ({ key: clean(a?.key, 40), label: clean(a?.label, 120), value: clean(a?.value, 500) }))
            .filter((a) => a.label && a.value);

        const iso = new Date(now).toISOString();
        const data = {
            ref: `L${now.toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
            client_key,
            campaign_slug,
            variant: clean(b.variant, 40),
            company: clean(b.company, 80),
            full_name,
            phone,
            email,
            city: clean(b.city, 80),
            address: clean(b.address, 160),
            answers,
            status: 'new',
            notes: [],
            history: [],
            consent_at: iso,
            user_id: ctx.state?.user ? String(ctx.state.user.id) : '',
            last_activity: iso,
        };

        // היומן קודם: גם אם שמירת הליד עצמו תיכשל, העותק כבר קיים
        // (כשל ביומן לבדו לא חוסם את הליד - רק כשל של שניהם מחזיר שגיאה לאתר)
        await journal('submit', data.ref, data, 'site').catch((err) =>
            strapi.log.error(`[pg-leads] כתיבה ליומן נכשלה: ${err instanceof Error ? err.message : String(err)}`),
        );
        await strapi.documents(LEAD_UID as any).create({ data: data as any });
        void notifyNewLead(data);
        ctx.body = { ok: true, ref: data.ref };
    },

    async inbox(ctx) {
        const user = ctx.state?.user;
        if (!user) return ctx.unauthorized('נדרשת התחברות');
        const admin = isAdmin(user);
        const access = admin ? [] : await accessRows(user);
        if (!admin && !access.length) return ctx.forbidden('אין הרשאה למסך הלידים');
        const where = admin ? {} : { campaign_slug: { $in: [...new Set(access.map((r) => r.campaign_slug))] } };
        const rows: any[] = await strapi.db.query(LEAD_UID as any).findMany({ where, orderBy: { createdAt: 'desc' }, limit: 5000 });
        const visible = admin ? rows : rows.filter((l) => access.some((r) => accessMatches(r, l)));
        ctx.body = {
            data: visible.map(view),
            role: admin ? 'admin' : 'provider',
            scope: access.map((r) => ({ campaign_slug: r.campaign_slug, company: r.company ?? '' })),
        };
    },

    async counts(ctx) {
        const user = ctx.state?.user;
        if (!user) return ctx.unauthorized('נדרשת התחברות');
        const admin = isAdmin(user);
        const access = admin ? [] : await accessRows(user);
        if (!admin && !access.length) {
            ctx.body = { data: { fresh: 0, access: false } };
            return;
        }
        const rows: any[] = await strapi.db.query(LEAD_UID as any).findMany({
            where: { status: 'new' },
            select: ['campaign_slug', 'company'],
            limit: 5000,
        });
        const fresh = admin ? rows.length : rows.filter((l) => access.some((r) => accessMatches(r, l))).length;
        ctx.body = { data: { fresh, access: true } };
    },

    async manage(ctx) {
        const user = ctx.state?.user;
        if (!user) return ctx.unauthorized('נדרשת התחברות');
        const { documentId } = ctx.params;
        const l: any = await strapi.documents(LEAD_UID as any).findOne({ documentId });
        if (!l) return ctx.notFound();
        if (!isAdmin(user) && !(await accessRows(user)).some((r) => accessMatches(r, l))) return ctx.notFound();

        const b = (ctx.request.body?.data ?? ctx.request.body ?? {}) as Record<string, unknown>;
        const at = new Date().toISOString();
        const by = who(user);
        const data: Record<string, unknown> = { last_activity: at };
        const change: Record<string, unknown> = {};

        if (typeof b.status === 'string' && (STATUSES as readonly string[]).includes(b.status) && b.status !== l.status) {
            data.status = b.status;
            data.history = [...(Array.isArray(l.history) ? l.history : []), { by, at, from: l.status, to: b.status }].slice(-MAX_NOTES);
            change.status = { from: l.status, to: b.status };
        }
        const note = clean(b.note, 1000);
        if (note) {
            const notes: any[] = Array.isArray(l.notes) ? l.notes : [];
            if (notes.length >= MAX_NOTES) return ctx.badRequest('יותר מדי הערות בליד הזה');
            data.notes = [...notes, { by, at, text: note }];
            change.note = note;
        }
        if (b.follow_up_at === null || b.follow_up_at === '') {
            data.follow_up_at = null;
            change.follow_up_at = null;
        } else if (typeof b.follow_up_at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.follow_up_at)) {
            data.follow_up_at = b.follow_up_at;
            change.follow_up_at = b.follow_up_at;
        }
        if (!Object.keys(change).length) return ctx.badRequest('אין שינוי');

        await journal('update', String(l.ref), change, normEmail(user.email) || String(user.id));
        await strapi.documents(LEAD_UID as any).update({ documentId, data: data as any });
        ctx.body = { data: view({ ...l, ...data }) };
    },

    async providers(ctx) {
        if (!isAdmin(ctx.state?.user)) return ctx.forbidden('אין הרשאה');
        ctx.body = { data: await listProviders() };
    },

    // הוספה / הסרה של שיוך חברת שירות - אדמין בלבד
    async setProvider(ctx) {
        const user = ctx.state?.user;
        if (!isAdmin(user)) return ctx.forbidden('אין הרשאה');
        const b = (ctx.request.body?.data ?? ctx.request.body ?? {}) as Record<string, unknown>;
        if (b.remove !== undefined) {
            const id = Number(b.remove);
            if (!Number.isInteger(id)) return ctx.badRequest('מזהה שגוי');
            const row = await strapi.db.query(ACCESS_UID as any).findOne({ where: { id } });
            if (row) {
                await journal('access-remove', '', row, normEmail(user.email));
                await strapi.db.query(ACCESS_UID as any).delete({ where: { id } });
            }
        } else {
            const email = normEmail(b.email);
            const campaign_slug = String(b.campaign_slug ?? '');
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) return ctx.badRequest('כתובת מייל לא תקינה');
            if (!/^[A-Za-z0-9_-]{1,40}$/.test(campaign_slug)) return ctx.badRequest('עסקה לא מוכרת');
            const company = clean(b.company, 80);
            const dup = await strapi.db.query(ACCESS_UID as any).findOne({ where: { email, campaign_slug, company } });
            if (!dup) {
                const row = { email, campaign_slug, company, name: clean(b.name, 80) };
                await journal('access-add', '', row, normEmail(user.email));
                await strapi.documents(ACCESS_UID as any).create({ data: row as any });
            }
        }
        ctx.body = { data: await listProviders() };
    },
}));
