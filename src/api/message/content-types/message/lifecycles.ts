// ─────────────────────────────────────────────────────────────
// Lifecycle hooks ל-message — אוסף ההודעות המשותף של אתרי הרשת
//
// afterCreate: SMS לנייד של הנמען אם הוא מנהל/רכז וההודעה היא התראת מערכת
// (בלי sender) — ראה utils/adminSms.ts.
// אתרי הרשת (אבדות, בעלי מקצוע, גמ"ח ארצי, דירוג, חכמי העדה, ועוד) כותבים
// לכאן דרך adsNotify/adsCode: { receiver, content, read } — וכך התראה על
// בקשת פרסום שהאדמין של אותו אתר היה מגלה רק בכניסה מקרית לתיבה, מגיעה
// אליו לנייד ברגע היצירה.
//
// בנוסף כל התראת מערכת מועתקת ל-items (mirrorToInbox): תיבת ההודעות בקהילה
// מציגה רק items, ובלי ההעתקה ההתראות של אתרי הרשת לא נראו בשום מקום.
//
// inbox_only: true — האתר הכותב מבקש תיבה בלבד, בלי SMS (למשל "ביקורת" שכותב
// לרכזי השכונות של העיר: הם רכזים של קהילה בשכונה, לא של האתר הזה).
//
// ה-relation לא זמין ב-event.result, ולכן שולפים את ההודעה מחדש עם receiver.
// כל כשל נבלע — יצירת ההודעה לעולם לא נופלת בגלל SMS.
// ─────────────────────────────────────────────────────────────

import { COMMUNITY_SITE_URL, extractLink, firstLine, notifyAdminBySms } from '../../../../utils/adminSms';

const NETWORK_LINK_RE = /^https:\/\/(?:[a-z0-9-]+\.)*gofreeil\.com(?:\/|$)/i;

/** מעתיק התראת מערכת לתיבה המוצגת. הסוג network_alert לא נמצא ברשימות הסוגים
 *  שב-adminSms.ts, ולכן ה-lifecycle של item לא שולח עליו SMS שני. */
async function mirrorToInbox(receiver: { id?: number; external_id?: string | null }, content: string): Promise<void> {
    const title = firstLine(content);
    if (!title) return;
    const link = extractLink(content, COMMUNITY_SITE_URL) ?? '';
    await strapi.documents('api::item.item').create({
        status: 'published',
        data: {
            label: title,
            category: 'message',
            description: content.trim().slice(title.length).trim(),
            icon: '🔔',
            // אותו מזהה שהתיבה בקהילה מחפשת לפיו (mapUpUser)
            user_id: receiver.external_id ?? String(receiver.id),
            status1: 'active',
            // תוכן של גולש יכול להכיל קישור זר — רק דומיין של הרשת הופך לכפתור
            extra_fields: { type: 'network_alert', read: false, ...(NETWORK_LINK_RE.test(link) ? { link } : {}) },
        },
    });
}

export default {
    async afterCreate(event: any) {
        const id = event?.result?.id;
        if (!id) return;
        try {
            const msg = (await strapi.db.query('api::message.message').findOne({
                where: { id },
                populate: ['receiver', 'sender'],
            })) as { content?: string; inbox_only?: boolean | null; receiver?: { id?: number; external_id?: string | null } | null; sender?: { id?: number } | null } | null;
            const receiverId = msg?.receiver?.id;
            if (!receiverId) return;

            const content = String(msg?.content ?? '');
            // הודעה עם שולח = צ'אט בין משתמשים (/api/messages בקהילה) — לא התראת ניהול
            if (!msg?.sender?.id) {
                const receiver = msg!.receiver!;
                // רק אחרי ה-commit: כשל בתוך הטרנזקציה של ההודעה היה מבטל גם אותה
                await strapi.db.transaction(async ({ onCommit }) => {
                    onCommit(() => setImmediate(() => mirrorToInbox(receiver, content).catch((err) =>
                        strapi.log.error(`[message] inbox mirror failed: ${err instanceof Error ? err.message : String(err)}`))));
                });
            }
            if (msg?.inbox_only === true) return;
            const title = firstLine(content) || 'הודעה חדשה בתיבת הניהול';
            const link = extractLink(content, COMMUNITY_SITE_URL) ?? `${COMMUNITY_SITE_URL}/messages`;
            await notifyAdminBySms({ userId: receiverId, title, link, source: 'message', hasSender: !!msg?.sender?.id });
        } catch (err) {
            strapi.log.warn(`[message] admin SMS hook failed: ${err instanceof Error ? err.message : String(err)}`);
        }
    },
};
