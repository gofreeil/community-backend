// התראות לטלפון באפליקציות של אתרי הרשת — ראו controllers/push.ts.
// auth: false בכוונה: הזיהוי מהעוגייה המשותפת gofreeil-auth, כמו ב-site-edit.
export default {
  routes: [
    { method: 'GET', path: '/push/state', handler: 'push.state', config: { auth: false } },
    { method: 'POST', path: '/push/on', handler: 'push.on', config: { auth: false } },
    { method: 'POST', path: '/push/off', handler: 'push.off', config: { auth: false } },
    { method: 'POST', path: '/push/pref', handler: 'push.pref', config: { auth: false } },
    { method: 'POST', path: '/push/fail', handler: 'push.fail', config: { auth: false } },
  ],
};
