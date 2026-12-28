// התראות לטלפון בכל אתרי הרשת. כל אתר טוען את הקובץ הזה מ-/sw.js שלו (importScripts), אחרי שקבע self.GF_ICON.
// הרישום: push-client.js; השליחה: src/utils/pushInbox.ts.
self.addEventListener('push', function (event) {
  var d = {};
  try { d = event.data.json(); } catch (e) { /* בלי תוכן: עדיין חייבים להציג משהו, אחרת הדפדפן לוקח את ההרשאה */ }
  event.waitUntil((async function () {
    await self.registration.showNotification(d.title || 'יוצאים לחירות', {
      body: d.body || 'יש הודעה חדשה', icon: self.GF_ICON, tag: d.tag || 'gf', dir: 'rtl', lang: 'he', data: { url: d.url || '/' }
    });
    // המספר על האייקון (אייפון ומחשב; באנדרואיד הטלפון מסמן לבד). push-client.js מנקה כשהאפליקציה נפתחת
    if (self.navigator.setAppBadge) { await self.navigator.setAppBadge((await self.registration.getNotifications()).length || 1); }
  })());
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var url = new URL((event.notification.data || {}).url || '/', self.location.origin);
  event.waitUntil((async function () {
    var win = url.origin === self.location.origin && (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))[0];
    if (win) {
      try {
        await win.focus();
        if (await win.navigate(url.href)) { return; }
      } catch (e) { /* חלון שה-Worker לא שולט בו: פותחים חדש */ }
    }
    return self.clients.openWindow(url.href);
  })());
});

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
