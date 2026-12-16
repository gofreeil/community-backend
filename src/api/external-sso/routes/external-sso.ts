// חיבור אתרים חיצוניים ליוצאים לחירות (ראה utils/externalSso.ts).
// users / exchange / invite / link / draft-warning / owner-report: שרת-לשרת, auth: false - האימות הוא חתימת Ed25519 שנבדקת ב-controller.
// code / my-profile / my-nickname: משתמש מחובר (JWT); ההרשאה ל-role authenticated מוקצית ב-bootstrap (src/index.ts).
export default {
    routes: [
        { method: 'POST', path: '/external-sso/users', handler: 'external-sso.users', config: { auth: false } },
        { method: 'POST', path: '/external-sso/exchange', handler: 'external-sso.exchange', config: { auth: false } },
        { method: 'POST', path: '/external-sso/invite', handler: 'external-sso.invite', config: { auth: false } },
        { method: 'POST', path: '/external-sso/draft-warning', handler: 'external-sso.draftWarning', config: { auth: false } },
        { method: 'POST', path: '/external-sso/link', handler: 'external-sso.link', config: { auth: false } },
        { method: 'POST', path: '/external-sso/owner-report', handler: 'external-sso.ownerReport', config: { auth: false } },
        { method: 'POST', path: '/external-sso/code', handler: 'external-sso.code' },
        { method: 'POST', path: '/external-sso/my-profile', handler: 'external-sso.myProfile' },
        { method: 'POST', path: '/external-sso/my-nickname', handler: 'external-sso.myNickname' },
    ],
};
