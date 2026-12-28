/* התראות לטלפון, קובץ אחד לכל אתרי הרשת: <script defer src="https://api.gofreeil.com/push-client.js"></script> + /sw.js באתר.
 *   - באפליקציה המותקנת בטלפון, למי שמחובר ועוד לא נשאל: הצעה קטנה בתחתית המסך; "לא עכשיו" = לא שואלים 30 יום.
 *   - <gf-push></gf-push> בדף האישי: שורת הפעלה / כיבוי במכשיר הזה, ומי שלא יכול רואה למה ומה עושים.
 *   - המכשיר תמיד של מי שמחובר עכשיו; התנתקות מפסיקה את ההתראות.
 *   - פתיחת האתר מנקה את המספר שעל האייקון ואת ההתראות שכבר הוצגו. */
(function () {
  'use strict';
  if (window.__gfPush || window.top !== window) { return; }
  window.__gfPush = true;
  var API = new URL('/api/push/', document.currentScript.src).href;
  var UA = navigator.userAgent, IOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1), ANDROID = /Android/.test(UA);
  var CAN = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  var state = null, on = false, busy = false, note = null, asked = 0;

  function get(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function set(k, v) { try { if (v) { localStorage.setItem(k, v); } else { localStorage.removeItem(k); } } catch (e) { /* בלי אחסון: רק בדף הזה */ } }
  function isApp() {
    return navigator.standalone === true || ['standalone', 'fullscreen', 'minimal-ui'].some(function (m) { return window.matchMedia('(display-mode: ' + m + ')').matches; });
  }
  // מזהה אקראי משותף לכל אתרי הרשת במכשיר, כדי שהודעה אחת לא תצלצל פעם בכל אפליקציה מותקנת
  function deviceId() {
    var m = /(?:^|; )gf_dev=([\w-]+)/.exec(document.cookie), id = m ? m[1] : Array.from(crypto.getRandomValues(new Uint8Array(12)), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    document.cookie = 'gf_dev=' + id + '; Path=/; Max-Age=34560000; SameSite=Lax; Secure' + (/(^|\.)gofreeil\.com$/.test(location.hostname) ? '; Domain=.gofreeil.com' : '');
    return id;
  }
  function post(path, data) {
    return fetch(API + path, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'gf-push' }, body: JSON.stringify(data) }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || !j.ok) { var e = new Error(j.msg || 'אין חיבור לשרת. נסו שוב בעוד דקה.'); e.said = true; throw e; }
      });
    });
  }
  function load() {
    return fetch(API + 'state', { credentials: 'include' }).then(function (r) { if (!r.ok) { throw new Error('state ' + r.status); } return r.json(); }).then(function (s) { state = s; return s; });
  }
  function worker() { return navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(function () { return navigator.serviceWorker.ready; }); }
  function b64(buf) { return btoa(String.fromCharCode.apply(null, new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function subscribe() {
    return worker().then(function (reg) {
      return reg.pushManager.getSubscription().then(function (sub) {
        if (!sub) { return null; }
        // רישום על מפתח ישן של השרת לא יקבל כלום
        return b64(sub.options.applicationServerKey) === state.key ? sub : sub.unsubscribe().then(function () { return null; });
      }).then(function (sub) {
        if (sub) { return sub; }
        var raw = atob(state.key.replace(/-/g, '+').replace(/_/g, '/')), key = new Uint8Array(raw.length);
        for (var i = 0; i < raw.length; i++) { key[i] = raw.charCodeAt(i); }
        return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      });
    });
  }
  function link(hello) {
    return subscribe().then(function (sub) {
      var mark = state.me + '|' + new Date().toDateString() + '|' + sub.endpoint;
      // פעם ביום שולחים שוב: אם השרת מחק את המכשיר, הוא חוזר לבד
      if (!hello && get('gfPush') === mark) { return; }
      var k = sub.toJSON().keys;
      return post('on', { endpoint: sub.endpoint, p256dh: k.p256dh, auth: k.auth, device: deviceId(), hello: !!hello }).then(function () { set('gfPush', mark); });
    });
  }
  function unlink(forget) {
    return navigator.serviceWorker.getRegistration('/').then(function (reg) { return reg && reg.pushManager.getSubscription(); }).then(function (sub) {
      return sub && post('off', { endpoint: sub.endpoint }).then(function () { return forget && sub.unsubscribe(); });
    }).then(function () { set('gfPush', ''); });
  }

  function turnOn() {
    if (busy) { return; }
    busy = true;
    draw({ text: 'מפעיל…' });
    // הבקשה מיד בלחיצה עצמה: ספארי מסרב אחרי המתנה
    Promise.resolve(Notification.requestPermission()).then(function (p) {
      if (p !== 'granted') { busy = false; draw(null); return; }
      set('gfPushOff', '');
      return (state ? Promise.resolve(state) : load()).then(function () { return link(true); }).then(function () { busy = false; on = true; draw(null); });
    }).catch(function (e) {
      busy = false;
      if (!e.said) { post('fail', { why: e.name + ': ' + e.message }).catch(function () { /* אין רשת, אין גם יומן */ }); }
      var msg = e.said ? e.message : 'שירות ההתראות של הדפדפן לא ענה. בדקו שיש חיבור לאינטרנט ונסו שוב. לא עוזר? פתחו את האתר ב-Chrome או ב-Edge.';
      draw({ text: msg, label: 'לנסות שוב', act: turnOn });
      if (!document.querySelector('gf-push')) { card(msg, 'לנסות שוב', turnOn, 'סגירה'); }
    });
  }
  function turnOff() {
    if (busy) { return; }
    busy = true;
    unlink(true).then(function () { busy = false; on = false; set('gfPushOff', '1'); draw(null); })
      .catch(function (e) { busy = false; draw({ text: e.said ? e.message : 'הכיבוי לא הצליח. נסו שוב.', label: 'לנסות שוב', act: turnOff }); });
  }

  function button(label, act, quiet) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'gfp-btn' + (quiet ? ' gfp-quiet' : '');
    b.textContent = label;
    b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); act(); });
    return b;
  }
  function status() {
    if (!CAN) {
      if (IOS && isApp()) { return { text: 'כדי לקבל התראות צריך לעדכן את האייפון לגרסה 16.4 ומעלה (הגדרות ← כללי ← עדכון תוכנה).' }; }
      return { text: IOS ? 'באייפון ההתראות מגיעות רק כשהאתר מותקן כאפליקציה: פתחו אותו ב-Safari, לחצו על כפתור השיתוף ← "הוספה למסך הבית", והיכנסו מהאייקון החדש.' : 'הדפדפן הזה לא תומך בהתראות. פתחו את האתר ב-Chrome.' };
    }
    if (state && !state.me) { return { text: 'כדי לקבל התראות לטלפון, התחברו לאתר.' }; }
    if (Notification.permission === 'denied') {
      return { text: 'ההתראות חסומות במכשיר הזה. כדי לפתוח: ' + (IOS ? 'הגדרות האייפון ← התראות ← שם האפליקציה ← אישור.' : ANDROID && isApp() ? 'לחיצה ארוכה על אייקון האפליקציה ← פרטים ← התראות ← הפעלה.' : 'לחצו על הסמל שליד כתובת האתר ← הרשאות ← התראות ← אישור.') };
    }
    if (on) { return { text: 'ההתראות מגיעות למכשיר הזה.', label: 'כיבוי', act: turnOff, quiet: true }; }
    return { text: ANDROID || IOS ? 'לקבל הודעות חדשות גם על מסך הטלפון?' : 'לקבל הודעות חדשות גם כשהאתר סגור?', label: 'הפעלה', act: turnOn };
  }
  function draw(n) {
    if (n !== undefined) { note = n; }
    var s = note || status();
    document.querySelectorAll('gf-push').forEach(function (el) {
      el.textContent = '';
      var t = document.createElement('span');
      t.textContent = '🔔 ' + s.text;
      el.appendChild(t);
      if (s.label) { el.appendChild(button(s.label, s.act, s.quiet)); }
    });
  }

  function card(text, label, act, no, onNo) {
    var old = document.getElementById('gfPushAsk'), box = document.createElement('div'), t = document.createElement('div');
    if (old) { old.remove(); }
    box.id = 'gfPushAsk';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'התראות לטלפון');
    t.textContent = text;
    box.appendChild(t);
    box.appendChild(button(label, function () { box.remove(); act(); }));
    box.appendChild(button(no, function () { box.remove(); if (onNo) { onNo(); } }, true));
    document.body.appendChild(box);
  }
  function offer(tries) {
    if (Notification.permission !== 'default' || Date.now() < +get('gfPushAsk') || document.getElementById('gfPushAsk') || busy) { return; }
    // לא מעל חלון פתוח
    if (document.querySelector('dialog[open], [aria-modal="true"]')) { if (tries) { setTimeout(offer, 5000, tries - 1); } return; }
    function later() { set('gfPushAsk', String(Date.now() + 30 * 86400000)); }
    card('לקבל התראות לטלפון? הודעות ועדכונים שמיועדים לך, גם כשהאפליקציה סגורה.', 'הפעלה', function () { later(); turnOn(); }, 'לא עכשיו', later);
  }

  function clear() {
    if (navigator.clearAppBadge) { navigator.clearAppBadge().catch(function () { /* לא מותקן */ }); }
    navigator.serviceWorker.getRegistration('/').then(function (reg) { return reg ? reg.getNotifications() : []; }).then(function (all) { all.forEach(function (n) { n.close(); }); }).catch(function () { /* אין מה לנקות */ });
  }
  // בטעינה, ובכל חזרה לאפליקציה: מי מחובר עכשיו, ומה צריך לעשות
  function check() {
    if (document.visibilityState !== 'visible' || Date.now() - asked < 60000) { return; }
    asked = Date.now();
    if (!CAN) { draw(); return; }
    clear();
    var granted = Notification.permission === 'granted', phoneApp = isApp() && (IOS || ANDROID);
    // גולש רגיל בדפדפן: אף בקשה לשרת
    if (!granted && !phoneApp && !document.querySelector('gf-push')) { return; }
    load().then(function (s) {
      if (busy) { return; }
      if (granted && s.me && !get('gfPushOff')) { return link(false).then(function () { on = true; }); }
      on = false;
      if (!s.me && get('gfPush')) { return unlink(false); }
      if (s.me && phoneApp && !granted) { setTimeout(offer, 4000, 6); }
    }).then(function () { if (!busy) { draw(); } }).catch(function (e) { window.console.log('gfPush', e); if (!busy) { draw(); } });
  }

  var css = document.createElement('style');
  css.textContent = 'gf-push{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:8px 12px;border:1px solid rgba(128,140,160,.45);border-radius:10px;font-size:14px;line-height:1.4;direction:rtl;text-align:right}'
    + 'gf-push:empty{display:none}gf-push span{flex:1 1 180px;min-width:0}'
    + '#gfPushAsk{position:fixed;z-index:2147483000;left:10px;right:10px;bottom:calc(76px + env(safe-area-inset-bottom));max-width:440px;margin:0 auto;padding:12px 14px;direction:rtl;text-align:right;font-size:15px;line-height:1.4;color:#e8eef5;background:#1b222b;border:1px solid #6fd3ff;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.55)}'
    + '.gfp-btn{flex:none;min-height:40px;min-width:92px;padding:6px 14px;border:0;border-radius:8px;font:inherit;font-weight:700;cursor:pointer;color:#06202c;background:#6fd3ff}'
    + '.gfp-btn.gfp-quiet{color:inherit;background:transparent;border:1px solid currentColor;font-weight:400}#gfPushAsk .gfp-btn{margin:10px 0 0 8px}';
  document.head.appendChild(css);
  // הדף האישי נפתח גם בלי טעינה מחדש (SvelteKit): הרכיב מצייר את עצמו כשהוא נכנס לדף
  customElements.define('gf-push', class extends HTMLElement { connectedCallback() { if ((state && state.me) || !CAN) { draw(); } else { asked = 0; check(); } } });
  document.addEventListener('visibilitychange', check);
  if (document.readyState === 'complete') { check(); } else { window.addEventListener('load', check); }
})();
