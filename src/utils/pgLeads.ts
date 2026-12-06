// ============================================================
// pgLeads.ts — רשת הביטחון של הלידים של קבוצות הרכישה.
//
// הלידים החליפו את טפסי גוגל, ולכן אסור שליד ילך לאיבוד. שלוש שכבות:
//   1. יומן הוספה-בלבד (pg-lead-journal): עותק מלא נכתב *לפני* שהליד עצמו
//      נשמר, ושוב על כל שינוי ועל כל מחיקה. טבלה נפרדת, בלי שום API.
//   2. מייל למנהל על כל ליד עם כל הפרטים - עותק שיושב מחוץ לשרת, כך שגם
//      איבוד של המסד כולו לא מוחק את הלידים.
//   3. אין נתיב מחיקה ב-API; מחיקה מפאנל Strapi נכתבת קודם ליומן.
// גיבוי המסד עצמו (pg_dump) הוא שכבה נפרדת, ברמת השרת.
// ============================================================

export const LEAD_UID = 'api::pg-lead.pg-lead';
export const JOURNAL_UID = 'api::pg-lead-journal.pg-lead-journal';
export const ACCESS_UID = 'api::pg-lead-provider.pg-lead-provider';

const ADMIN_EMAIL = process.env.PG_LEADS_ADMIN_EMAIL || 'yahavanter@gmail.com';
const SITE_URL = (process.env.PG_SITE_URL || 'https://groups.gofreeil.com').replace(/\/$/, '');

const esc = (v: unknown) =>
    String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const normEmail = (s: unknown) => String(s ?? '').trim().toLowerCase();

/** שורה ביומן. זורקת בכשל - הקורא מחליט אם זה עוצר את הפעולה. */
export async function journal(kind: string, leadRef: string, payload: unknown, by = ''): Promise<void> {
    await strapi.db.query(JOURNAL_UID as any).create({
        data: {
            documentId: `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
            kind,
            lead_ref: leadRef,
            by: by.slice(0, 120),
            payload,
            at: new Date().toISOString(),
        },
    });
}

function sendMail(to: string | string[], subject: string, lines: [string, unknown][], footer = ''): void {
    const rows = lines.filter(([, v]) => String(v ?? '').trim() !== '');
    // לא ממתינים למייל: תקלה בדואר לא צריכה להפיל ליד שכבר נשמר
    void Promise.resolve()
        .then(() =>
            strapi.plugin('email').service('email').send({
                to,
                subject,
                text: `${subject}\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n${footer}`,
                html: `<div dir="rtl" style="font-family:Arial,sans-serif"><h3>${esc(subject)}</h3><table cellpadding="4">${rows
                    .map(([k, v]) => `<tr><td><b>${esc(k)}</b></td><td>${esc(v)}</td></tr>`)
                    .join('')}</table><p>${esc(footer)}</p></div>`,
            })
        )
        .catch((err) => strapi.log.error(`[pg-leads] מייל נכשל: ${err instanceof Error ? err.message : String(err)}`));
}

/** מי מחברות השירות רשאי לראות את הליד הזה (לפי עסקה + חברה). */
export function accessMatches(row: any, lead: { campaign_slug?: string; company?: string }): boolean {
    if (row.campaign_slug !== lead.campaign_slug) return false;
    const c = String(row.company ?? '').trim();
    return c === '' || c === String(lead.company ?? '').trim();
}

/** עותק מלא למנהל + הודעה קצרה (בלי פרטי קשר) לחברות השירות המשויכות. */
export async function notifyNewLead(lead: any): Promise<void> {
    const answers: [string, unknown][] = Array.isArray(lead.answers)
        ? lead.answers.map((a: any) => [String(a?.label ?? ''), a?.value])
        : [];
    sendMail(
        ADMIN_EMAIL,
        `📥 ליד חדש: ${lead.full_name} - ${lead.campaign_slug}${lead.company ? ` (${lead.company})` : ''}`,
        [
            ['מספר פנייה', lead.ref],
            ['עסקה', lead.campaign_slug + (lead.variant ? ` / ${lead.variant}` : '')],
            ['חברה', lead.company],
            ['שם', lead.full_name],
            ['נייד', lead.phone],
            ['מייל', lead.email],
            ['עיר', lead.city],
            ['כתובת', lead.address],
            ...answers,
        ],
        `לניהול: ${SITE_URL}/leads`,
    );
    try {
        const rows: any[] = await strapi.db.query(ACCESS_UID as any).findMany({ where: { campaign_slug: lead.campaign_slug }, limit: 200 });
        const to = [...new Set(rows.filter((r) => accessMatches(r, lead)).map((r) => normEmail(r.email)).filter(Boolean))];
        if (to.length) {
            sendMail(
                to,
                'ליד חדש ממתין לכם בקבוצות הרכישה',
                [['מספר פנייה', lead.ref], ['עיר', lead.city]],
                `הפרטים המלאים במסך הלידים (בהתחברות): ${SITE_URL}/leads`,
            );
        }
    } catch (err) {
        strapi.log.error(`[pg-leads] הודעה לחברות השירות נכשלה: ${err instanceof Error ? err.message : String(err)}`);
    }
}

/** נקרא מ-beforeDelete: עותק מלא ליומן ומייל למנהל. כשל כאן עוצר את המחיקה. */
export async function journalBeforeDelete(event: any): Promise<void> {
    const rows: any[] = await strapi.db.query(LEAD_UID as any).findMany({ where: event?.params?.where });
    if (!rows.length) return;
    for (const row of rows) await journal('delete', String(row.ref ?? row.id), row, 'strapi');
    strapi.log.warn(`[pg-leads] נמחקים ${rows.length} לידים - עותק מלא נשמר ביומן`);
    sendMail(
        ADMIN_EMAIL,
        `🗑️ נמחקו ${rows.length} לידים בקבוצות הרכישה`,
        rows.slice(0, 50).map((r) => [String(r.ref ?? r.id), `${r.full_name} ${r.phone}`]),
        'עותק מלא נשמר ב-Strapi תחת "PG · Lead Journal".',
    );
}
