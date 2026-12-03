// רשת ביטחון לחנות החירות: אף מוצר או חנות לא נמחקים בלי עותק מלא בארכיון
// (shop-deleted-record) ובלי שמנהל האתר יודע על כך.
//
// נקרא מ-beforeDelete / beforeDeleteMany, כך שהוא תופס כל מחיקה שעוברת דרך
// Strapi (המוכר, פאנל החנות, פאנל Strapi, קוד). אם הארכוב נכשל - נזרקת שגיאה
// והמחיקה לא מתבצעת. מחיקה ישירה ב-SQL או איבוד המסד מכוסים רק בגיבוי.

const ARCHIVE_UID = 'api::shop-deleted-record.shop-deleted-record';
const ADMIN_EMAIL = 'yahavanter@gmail.com';

const esc = (v: unknown) =>
  String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function archiveBeforeDelete(uid: string, label: string, event: any): Promise<void> {
  const rows: any[] = await strapi.db.query(uid as any).findMany({ where: event?.params?.where });
  if (!rows.length) return;

  const now = new Date().toISOString();
  const titles: string[] = [];
  for (const row of rows) {
    const title = String(row.name ?? row.store_name ?? row.documentId ?? row.id);
    await strapi.db.query(ARCHIVE_UID as any).create({
      data: {
        documentId: `${label}-${row.id}-${Date.now()}`,
        source: uid,
        source_id: row.id,
        source_document_id: row.documentId ?? null,
        title: title.slice(0, 250),
        seller_email: row.seller_email ?? null,
        data: row,
        deleted_at: now,
      },
    });
    titles.push(title);
  }

  strapi.log.warn(`[shop-archive] נמחקות ${rows.length} רשומות מ-${uid} - עותק נשמר בארכיון`);

  // לא ממתינים למייל: תקלה בדואר לא צריכה לעכב או להפיל מחיקה שכבר גובתה
  const subject = `🗑️ נמחקו ${rows.length} ${label === 'store' ? 'חנויות' : 'מוצרים'} בחנות החירות`;
  const list = titles.slice(0, 50);
  void Promise.resolve()
    .then(() =>
      strapi.plugin('email').service('email').send({
        to: ADMIN_EMAIL,
        subject,
        text: `${subject}\n${list.join('\n')}\nעותק מלא נשמר ב-Strapi תחת "Shop · Deleted Record".`,
        html: `<div dir="rtl"><p>${esc(subject)}</p><ul>${list.map((t) => `<li>${esc(t)}</li>`).join('')}</ul><p>עותק מלא נשמר ב-Strapi תחת "Shop · Deleted Record".</p></div>`,
      })
    )
    .catch((err) => strapi.log.error(`[shop-archive] מייל על מחיקה נכשל: ${err instanceof Error ? err.message : String(err)}`));
}
