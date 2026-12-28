// התראות לטלפון בכל אתרי הרשת. כל אתר טוען את הקובץ הזה מ-/sw.js שלו (importScripts), אחרי שקבע self.GF_ICON.
// הרישום: push-client.js; השליחה: src/utils/pushInbox.ts.
// האתר פתוח מול העיניים: הוא משמיע את הצליל שלנו, וההתראה עצמה שקטה. לא ענה מיד = הצליל של המכשיר
async function rung() {
  var win = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find(function (w) { return w.visibilityState === 'visible'; });
  if (!win) { return false; }
  return new Promise(function (done) {
    var ch = new MessageChannel();
    ch.port1.onmessage = function (e) { done(e.data === true); };
    setTimeout(done, 700, false);
    win.postMessage('gf-sound', [ch.port2]);
  });
}

self.addEventListener('push', function (event) {
  var d = {};
  try { d = event.data.json(); } catch (e) { /* בלי תוכן: עדיין חייבים להציג משהו, אחרת הדפדפן לוקח את ההרשאה */ }
  event.waitUntil((async function () {
    await self.registration.showNotification(d.title || 'יוצאים לחירות', {
      body: d.body || 'יש הודעה חדשה', icon: self.GF_ICON, tag: d.tag || 'gf', silent: await rung(), dir: 'rtl', lang: 'he', data: { url: d.url || '/' }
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
