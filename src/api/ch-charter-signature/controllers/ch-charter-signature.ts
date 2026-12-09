import { factories } from '@strapi/strapi';

const UID = 'api::ch-charter-signature.ch-charter-signature' as const;

// בעלי האתר — עורכים כל חתימה גם בלי app_role בבאקאנד (רשת ביטחון, כמו בפרונט)
const SUPER_ADMIN_EMAILS = new Set(['yahavanter@gmail.com']);

// שדות שהחותם/רכז רשאים לעדכן דרך self-update. סטטוס/פסילה נשארים לאדמין בלבד.
const SELF_EDITABLE_FIELDS = ['name', 'businessName', 'role', 'city', 'email', 'phone'] as const;

function isPrivilegedEditor(user: any): boolean {
    if (!user) return false;
    const email = String(user.email ?? '').trim().toLowerCase();
    if (SUPER_ADMIN_EMAILS.has(email)) return true;
    return ['super_admin', 'ch_admin', 'ch_coordinator'].includes(user.app_role);
}

function ownsEntry(user: any, entry: any): boolean {
    const userEmail = String(user?.email ?? '').trim().toLowerCase();
    const entryEmail = String(entry?.email ?? '').trim().toLowerCase();
    return !!userEmail && userEmail === entryEmail;
}

/** אימות שרת-לשרת בלבד (API Token) — אותו כלל כמו community-user.adminSmsSend: fail-closed */
function requireServerToken(ctx: any): boolean {
    const strat = ctx.state?.auth?.strategy?.name;
    return !!strat && strat !== 'users-permissions';
}

export default factories.createCoreController(UID, ({ strapi }) => ({
    // GET /ch-charter-signatures/mine — החתימה של המשתמש המחובר (התאמה לפי email, שדה private).
    // מחזיר גם את השדות הפרטיים — זה המידע של החותם עצמו, למילוי טופס העריכה.
    async mine(ctx) {
        const user = ctx.state?.user;
        if (!user) return ctx.unauthorized('נדרשת התחברות');
        const email = String(user.email ?? '').trim();
        if (!email) return void (ctx.body = { data: null });

        const entries = await strapi.documents(UID).findMany({
            filters: { email: { $eqi: email } },
            sort: { createdAt: 'desc' },
            limit: 1,
        });
        ctx.body = { data: entries?.[0] ?? null };
    },

    // PUT /ch-charter-signatures/:documentId/self-update — עריכת פרטי חתימה.
    // מותר: לחותם עצמו (email תואם), לסופר-אדמין, ל-ch_admin ולרכז (ch_coordinator).
    async selfUpdate(ctx) {
        const user = ctx.state?.user;
        if (!user) return ctx.unauthorized('נדרשת התחברות');

        const { documentId } = ctx.params;
        const entry = await strapi.documents(UID).findOne({ documentId });
        if (!entry) return ctx.notFound();

        if (!isPrivilegedEditor(user) && !ownsEntry(user, entry)) {
            return ctx.forbidden('אין הרשאה לערוך חתימה זו');
        }

        const body = (ctx.request.body?.data ?? ctx.request.body ?? {}) as Record<string, unknown>;
        const data: Record<string, string | null> = {};
        for (const field of SELF_EDITABLE_FIELDS) {
            if (!(field in body)) continue;
            const raw = body[field];
            const trimmed = raw == null ? '' : String(raw).trim();
            data[field] = trimmed === '' ? null : trimmed.slice(0, 200);
        }
        if (data.name === null) return ctx.badRequest('name is required');
        if (Object.keys(data).length === 0) return void (ctx.body = { ok: true, data: entry });

        const updated = await strapi.documents(UID).update({ documentId, data: data as any });
        ctx.body = { ok: true, data: updated };
    },

    // GET /ch-charter-signatures/signed-contacts — לזיהוי אוטומטי מאתרי-אחות (למשל
    // "קהילה בשכונה"): רשימת טלפונים/מיילים של מי שחתום, כדי להציג תווית "חתום על
    // אמנת המוסר" בלי שהמשתמש יצטרך לסמן זאת ידנית שם. שרת-לשרת בלבד (STRAPI_TOKEN) -
    // email/phone הם שדות private, ולכן חסומים ב-find/findOne הרגילים גם עם הטוקן;
    // הנתיב הזה חושף רק אותם, ורק למי שמאומת כשרת (לא לגולש רגיל).
    async signedContacts(ctx) {
        if (!requireServerToken(ctx)) return ctx.forbidden('server-to-server token required');
        const entries = await strapi.documents(UID).findMany({
            filters: { status: 'signed' },
            fields: ['email', 'phone'],
            limit: 5000,
        });
        ctx.body = {
            data: (entries ?? []).map((e: any) => ({ email: e.email ?? null, phone: e.phone ?? null })),
        };
    },
    // POST /ch-charter-signatures/sync-signed - אתר-אחות (פנויים/פנויות) מדווח שמשתמש חתם
    // על האמנה אצלו; מתעד חתימה גם כאן כדי שכל האתרים יציגו אותו כחתום. שרת-לשרת בלבד.
    // אידמפוטנטי: אם כבר קיימת חתימה פעילה לאותו מייל/טלפון - לא יוצרים כפולה.
    async syncSigned(ctx) {
        if (!requireServerToken(ctx)) return ctx.forbidden('server-to-server token required');
        const body = (ctx.request.body?.data ?? ctx.request.body ?? {}) as Record<string, unknown>;
        const clean = (v: unknown) => (v == null ? '' : String(v).trim().slice(0, 200));
        const name = clean(body.name);
        const email = clean(body.email).toLowerCase();
        const phone = clean(body.phone);
        const city = clean(body.city);
        if (!name || (!email && !phone)) return ctx.badRequest('name and email/phone required');

        const or: any[] = [];
        if (email) or.push({ email: { $eqi: email } });
        if (phone) or.push({ phone });
        const existing = await strapi.documents(UID).findMany({ filters: { $or: or }, limit: 5 });
        // חתימה שנפסלה נשארת נפסלת - לא מחייים אותה בסנכרון
        if (existing?.length) return void (ctx.body = { ok: true, created: false });

        const created = await strapi.documents(UID).create({
            data: {
                name, email: email || null, phone: phone || null, city: city || null,
                status: 'signed', signedDate: new Date().toISOString().slice(0, 10), acceptedTerms: true,
            } as any,
        });
        ctx.body = { ok: true, created: true, documentId: (created as any)?.documentId };
    },
}));
