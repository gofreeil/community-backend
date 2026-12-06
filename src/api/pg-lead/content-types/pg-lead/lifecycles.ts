import { journalBeforeDelete } from '../../../../utils/pgLeads';

// אין נתיב מחיקה ב-API, אבל מפאנל Strapi או מקוד אפשר למחוק. כל מחיקה כזו
// נכתבת קודם ליומן (עותק מלא) ונשלחת למנהל; אם הכתיבה נכשלת - המחיקה נעצרת.
export default {
    async beforeDelete(event: any) {
        await journalBeforeDelete(event);
    },
    async beforeDeleteMany(event: any) {
        await journalBeforeDelete(event);
    },
};
