// לידים של קבוצות הרכישה. אין core router בכוונה: אין CRUD גולמי לאף תפקיד,
// ואין שום נתיב מחיקה. ההרשאות ניתנות ב-bootstrap (src/index.ts), והבדיקה
// מי רואה מה נאכפת ב-controller.
//   POST /pg-leads/submit              - קבלת ליד (ציבורי; נקרא משרת האתר)
//   GET  /pg-leads/inbox               - הלידים שהמשתמש רשאי לראות
//   GET  /pg-leads/counts              - כמה לידים חדשים ממתינים לו
//   POST /pg-leads/:documentId/manage  - סטטוס / הערה / מועד חזרה
//   GET|POST /pg-leads/providers       - מי מחברות השירות רואה מה (אדמין)
export default {
    routes: [
        { method: 'POST', path: '/pg-leads/submit', handler: 'pg-lead.submit' },
        { method: 'GET', path: '/pg-leads/inbox', handler: 'pg-lead.inbox' },
        { method: 'GET', path: '/pg-leads/counts', handler: 'pg-lead.counts' },
        { method: 'GET', path: '/pg-leads/providers', handler: 'pg-lead.providers' },
        { method: 'POST', path: '/pg-leads/providers', handler: 'pg-lead.setProvider' },
        { method: 'POST', path: '/pg-leads/:documentId/manage', handler: 'pg-lead.manage' },
    ],
};
