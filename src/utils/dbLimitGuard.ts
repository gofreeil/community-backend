import type { Core } from '@strapi/strapi';

// רשת ביטחון משותפת לכל האתרים שיושבים על ה-Strapi הזה.
//
// עמודת `string` ב-Postgres היא varchar(255). ערך ארוך יותר לא נדחה בצורה
// מסודרת: המסד נכשל, ו-Strapi מחזיר "500 Internal Server Error" גנרי בלי שום
// פירוט, כך שכל הרשומה (עסק, הרשמה, הגשה) לא נשמרת בגלל שדה אחד, והמשתמש לא
// יודע למה. כך נפל באינדקס קישור וואטסאפ של 480 תווים (2026-12-09).
//
// הגנה כאן: לפני יצירה/עדכון, שדה string ארוך מ-255 נחתך ל-255 והרשומה
// נשמרת, ונרשמת שורת אזהרה ביומן. ואם הכתיבה נכשלת מסיבה אחרת, הסיבה האמיתית
// נרשמת ביומן במקום ה-500 הגנרי.
//
// לא נוגעים בשדה שהוגדרה לו maxLength עד 255: ל-Strapi יש עליו ולידציה משלו
// שמחזירה 400 ברור. ורק באוספי api:: — לא במשתמשים ובתוספים.
// כל כשל בהגנה עצמה נבלע (אזהרה בלבד) ולעולם לא חוסם כתיבה.

export const DB_STRING_MAX = 255;

/**
 * חותך שדות string ארוכים מדי ב-`data` (במקום). Postgres סופר תווים (code points)
 * ולא יחידות UTF-16, ולכן סופרים ככה וחותכים בלי לפצל זוג surrogate (אימוג'י).
 * @returns רשימת "שם(אורך מקורי)" לכל שדה שנחתך
 */
export function fitStringsToDb(
  attributes: Record<string, any> | undefined,
  data: Record<string, any> | undefined
): string[] {
  const cut: string[] = [];
  if (!attributes || !data || typeof data !== 'object') return cut;
  for (const [name, attr] of Object.entries(attributes)) {
    if (attr?.type !== 'string') continue;
    if (typeof attr.maxLength === 'number' && attr.maxLength <= DB_STRING_MAX) continue;
    const v = data[name];
    if (typeof v !== 'string' || v.length <= DB_STRING_MAX) continue;
    const chars = Array.from(v);
    if (chars.length <= DB_STRING_MAX) continue;
    data[name] = chars.slice(0, DB_STRING_MAX).join('');
    cut.push(`${name}(${chars.length})`);
  }
  return cut;
}

export function registerDbLimitGuard(strapi: Core.Strapi) {
  strapi.documents.use(async (context: any, next: () => Promise<any>): Promise<any> => {
    const uid: string = context?.uid ?? '';
    const action: string = context?.action ?? '';
    if (!uid.startsWith('api::') || (action !== 'create' && action !== 'update')) {
      return next();
    }

    try {
      const attrs = (strapi.contentTypes as any)?.[uid]?.attributes;
      const cut = fitStringsToDb(attrs, context?.params?.data);
      if (cut.length) {
        strapi.log.warn(`[db-limit] ${uid} ${action}: שדות מעל 255 תווים נחתכו: ${cut.join(', ')}`);
      }
    } catch (e) {
      strapi.log.warn(`[db-limit] ההגנה נכשלה (הכתיבה ממשיכה): ${e instanceof Error ? e.message : String(e)}`);
    }

    try {
      return await next();
    } catch (e: any) {
      // ולידציה (400) היא תשובה רגילה למשתמש, לא תקלה; כל השאר — הסיבה האמיתית ליומן
      if (e?.name !== 'ValidationError' && e?.name !== 'ApplicationError') {
        strapi.log.error(
          `[documents] ${uid} ${action} נכשל: ${e instanceof Error ? e.message : String(e)}`
        );
      }
      throw e;
    }
  });
}
