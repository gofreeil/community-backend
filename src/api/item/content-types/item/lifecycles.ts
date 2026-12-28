// ─────────────────────────────────────────────────────────────
// Lifecycle hooks ל-item — האוסף המשותף של "קהילה בשכונה" ואתרי הפריטים
//
// afterCreate: item מסוג הודעה/התראה (category 'message' או 'admin_alert')
// הוא רשומה בתיבת ההודעות של user_id. כשהנמען הוא מנהל — SMS לנייד שלו
// (ראה utils/adminSms.ts). ככה כל התראת ניהול של הקהילה — בקשת פרסום, בקשת
// רכז, תקלה שהפילה עמוד, בקשת שכונה, קריאה לשדכן, משאלה חדשה... — מגיעה
// לנייד ברגע היצירה, בלי לגעת בעשרים נקודות היצירה בצד האתר.
//
// הודעות לגולשים רגילים (אישור פרסומת, השלמת פרופיל) עוברות כאן גם, אבל
// נופלות בבדיקת התפקיד ב-notifyAdminBySms — לא נשלח SMS למי שאינו מנהל.
// גם אצל מנהל/רכז נשלחות רק התראות חשובות לתפקידו (isImportantFor); הודעות
// אישיות שלו נשארות בתיבה.
// כל כשל נבלע — יצירת הפריט לעולם לא נופלת בגלל SMS.
// ─────────────────────────────────────────────────────────────

import { COMMUNITY_SITE_URL, extractLink, notifyAdminBySms, oneLine } from '../../../../utils/adminSms';
import { pushInbox } from '../../../../utils/pushInbox';
import { networkHost } from '../../../../utils/webPush';

// יעד ברירת מחדל לפי סוג ההתראה (זהה ל-MSG_TYPE_LINKS באתר) — כדי שהקישור ב-SMS יוביל ישר למסך האישור
const TYPE_LINKS: Record<string, string> = {
    coordinator_request: '/admin#coord-requests',
    location_request: '/admin#pending-neighborhoods',
    neighborhood_request: '/admin#pending-neighborhoods',
    singles_review: '/admin/singles-review',
    ad_submission: '/admin/ads-review',
    wish_request: '/admin#pending-wishes',
    design_help_request: '/admin/ads-review',
    singles_access: '/admin/singles-review',
    matchmaker_request: '/admin/singles-review',
    quiz_suggestion: '/admin/quiz-suggestions',
};

const INBOX_CATEGORIES = new Set(['message', 'admin_alert']);

// כל אתרי הרשת כותבים לאותו אוסף items. אתר שאינו הקהילה מסמן על ההודעה מאיזה אתר היא יצאה
// (extra_fields.site_url + site_name), וה-SMS מקשר לאתר הזה ונפתח בשמו. בלי הסימון - קהילה בשכונה.
// רק דומיין של הרשת מתקבל, כדי שתוכן של גולש לא יכניס קישור זר ל-SMS של מנהל.
const NETWORK_ORIGIN_RE = /^https:\/\/(?:[a-z0-9-]+\.)*gofreeil\.com$/;

function siteOf(ef: { site_url?: unknown; site_name?: unknown } | null): { origin: string; name: string; own: boolean } {
    const origin = typeof ef?.site_url === 'string' ? ef.site_url.trim().replace(/\/$/, '') : '';
    if (!NETWORK_ORIGIN_RE.test(origin) || origin === COMMUNITY_SITE_URL) return { origin: COMMUNITY_SITE_URL, name: 'קהילה בשכונה', own: true };
    const name = typeof ef?.site_name === 'string' ? oneLine(ef.site_name).slice(0, 40) : '';
    return { origin, name: name || 'קהילה בשכונה', own: false };
}

// item הוא draftAndPublish: כל עדכון של מסמך מפורסם (סימון "נקראה", "טופלה", "✅ אושר ·")
// מפרסם אותו מחדש כשורה חדשה — ו-afterCreate רץ שוב. בלי הבדיקה הזו כל עדכון שלח
// SMS נוסף כאילו ההתראה חדשה (18.11.2026: "פנוי חדש" נשלח שוב ברגע הסימון כנקראה).
// בפרסום מחדש createdAt נשמר מהמקור, ולכן התראה חדשה באמת = createdAt של ממש עכשיו.
const REPUBLISH_AGE_MS = 2 * 60_000;

function isRepublish(createdAt: unknown): boolean {
    if (createdAt == null || createdAt === '') return false;
    const t = new Date(createdAt as string | number | Date).getTime();
    return Number.isFinite(t) && Date.now() - t > REPUBLISH_AGE_MS;
}

export default {
    async afterCreate(event: any) {
        const r = event?.result as
            | { id?: number; documentId?: string; category?: string; user_id?: string | null; label?: string; description?: string; icon?: string; extra_fields?: unknown; createdAt?: unknown }
            | undefined;
        if (!r || !INBOX_CATEGORIES.has(String(r.category ?? ''))) return;
        if (isRepublish(r.createdAt)) return;
        const uid = String(r.user_id ?? '').trim();
        if (!uid) return;
        try {
            const label = oneLine(r.label ?? '') || 'התראת ניהול חדשה';
            let ef: { type?: unknown; link?: unknown; review_link?: unknown; site_url?: unknown; site_name?: unknown } | null = null;
            const rawEf = r.extra_fields;
            if (rawEf && typeof rawEf === 'object') ef = rawEf as typeof ef;
            else if (typeof rawEf === 'string') { try { ef = JSON.parse(rawEf); } catch { ef = null; } }
            const efType = ef && typeof ef.type === 'string' ? ef.type : null;
            const explicit = [ef?.link, ef?.review_link].find((l): l is string => typeof l === 'string' && l.startsWith('/'));
            const path = explicit ?? (efType ? TYPE_LINKS[efType] : undefined);
            const site = siteOf(ef);
            const title = `${site.name} · ${label}`;
            // אתר אחר ברשת בלי נתיב מפורש: דף הבית שלו (תיבת /messages קיימת רק בקהילה)
            const link = path
                ? `${site.origin}${path}`
                : (extractLink(r.description ?? '', site.origin) ?? (site.own ? `${site.origin}/messages` : site.origin));
            // כל נמען, לא רק מנהל: התראה לטלפון במכשירים שהפעיל. הודעה שנוצרה "נקראה" (העתק לשולח) לא מתריעה
            if ((ef as { read?: unknown } | null)?.read !== true) {
                const push = { key: r.documentId ?? `id${r.id}`, userId: uid, label, link: networkHost(ef?.link) ? String(ef?.link) : link };
                // אחרי ה-commit, כמו ב-message: שאילתה על טרנזקציה שנסגרה נופלת
                await strapi.db.transaction(async ({ onCommit }) => {
                    onCommit(() => setImmediate(() => pushInbox(push).catch((err) =>
                        strapi.log.warn(`[push] inbox failed: ${err instanceof Error ? err.message : String(err)}`))));
                });
            }
            await notifyAdminBySms({ externalId: uid, title, link, source: 'item', category: r.category, efType });
        } catch (err) {
            strapi.log.warn(`[item] admin SMS hook failed: ${err instanceof Error ? err.message : String(err)}`);
        }
    },
};
