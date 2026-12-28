/* התראות לטלפון, קובץ אחד לכל אתרי הרשת: <script defer src="https://api.gofreeil.com/push-client.js"></script> + /sw.js באתר.
 *   - דלוק כברירת מחדל, בלי שאלה שלנו: באפליקציה המותקנת בטלפון בקשת האישור של הטלפון עולה בנגיעה הראשונה
 *     (הדפדפן מחייב אותה). סירבו: לא מבקשים שוב 30 יום.
 *   - <gf-push></gf-push> בדף האישי: מתג "התראות ו-SMS" לחשבון, בכל האתרים. כבוי = בלי התראות ובלי SMS.
 *     מתחתיו כתוב לאן ההודעות מגיעות, ומי שלא יכול לקבל התראה רואה למה ומה עושים.
 *   - המכשיר תמיד של מי שמחובר עכשיו; התנתקות מפסיקה את ההתראות.
 *   - האתר פתוח כשמגיעה התראה: נשמע הצליל שלנו (push-sounds.js), ובאפליקציה המותקנת אפשר להחליף אותו בדף האישי.
 *   - פתיחת האתר מנקה את המספר שעל האייקון ואת ההתראות שכבר הוצגו. */
(function () {
  'use strict';
  if (window.__gfPush || window.top !== window) { return; }
  window.__gfPush = true;
  var API = new URL('/api/push/', document.currentScript.src).href;
  var UA = navigator.userAgent, IOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1), ANDROID = /Android/.test(UA);
  var CAN = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  var state = null, on = false, busy = false, note = null, asked = 0, down = false;

  function get(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function set(k, v) { try { if (v) { localStorage.setItem(k, v); } else { localStorage.removeItem(k); } } catch (e) { /* בלי אחסון: רק בדף הזה */ } }
  function isApp() {
    return navigator.standalone === true || ['standalone', 'fullscreen', 'minimal-ui'].some(function (m) { return window.matchMedia('(display-mode: ' + m + ')').matches; });
  }
  function cookie(k, v) { document.cookie = k + '=' + v + '; Path=/; Max-Age=34560000; SameSite=Lax; Secure' + (/(^|\.)gofreeil\.com$/.test(location.hostname) ? '; Domain=.gofreeil.com' : ''); }
  // מזהה אקראי משותף לכל אתרי הרשת במכשיר, כדי שהודעה אחת לא תצלצל פעם בכל אפליקציה מותקנת
  function deviceId() {
    var m = /(?:^|; )gf_dev=([\w-]+)/.exec(document.cookie), id = m ? m[1] : Array.from(crypto.getRandomValues(new Uint8Array(12)), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    cookie('gf_dev', id);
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
  function unlink() {
    return navigator.serviceWorker.getRegistration('/').then(function (reg) { return reg && reg.pushManager.getSubscription(); }).then(function (sub) {
      return sub && post('off', { endpoint: sub.endpoint });
    }).then(function () { set('gfPush', ''); });
  }

  function fail(e, retry) {
    busy = false;
    var msg = e.said ? e.message : 'שירות ההתראות של הדפדפן לא ענה. בדקו שיש חיבור לאינטרנט ונסו שוב. לא עוזר? פתחו את האתר ב-Chrome או ב-Edge.';
    draw({ text: msg, label: 'לנסות שוב', act: retry });
    if (!document.querySelector('gf-push')) { card(msg, 'לנסות שוב', retry, 'סגירה'); }
  }
  function turnOn() {
    if (busy) { return; }
    busy = true;
    draw({ text: 'מפעיל…' });
    // הבקשה מיד בלחיצה עצמה: ספארי מסרב אחרי המתנה
    var asked = CAN && Notification.permission === 'default' ? Promise.resolve(Notification.requestPermission()) : Promise.resolve(CAN && Notification.permission);
    asked.then(function (p) {
      if (p === 'default') { set('gfPushAsk', String(Date.now() + 30 * 86400000)); }
      return (state ? Promise.resolve() : load()).then(function () { return state.on ? null : post('pref', { on: true }); }).then(function () {
        state.on = true;
        if (p !== 'granted') { return; }
        set('gfPushOff', '');
        return link(true).then(function () { on = true; });
      });
    }).then(function () { busy = false; draw(null); }).catch(function (e) {
      if (!e.said) { post('fail', { why: e.name + ': ' + e.message }).catch(function () { /* אין רשת, אין גם יומן */ }); }
      fail(e, turnOn);
    });
  }
  function turnOff() {
    if (busy) { return; }
    busy = true;
    draw({ text: 'מכבה…' });
    post('pref', { on: false }).then(function () { busy = false; state.on = false; draw(null); })
      .catch(function (e) { fail(e.said ? e : { said: true, message: 'הכיבוי לא הצליח. בדקו שיש חיבור לאינטרנט ונסו שוב.' }, turnOff); });
  }

  // הצליל. הבחירה בעוגייה משותפת, ולכן היא אחת לכל האפליקציות במכשיר
  var ctx = null, loading = null;
  function sounds() {
    return loading || (loading = new Promise(function (ok, no) {
      var s = document.createElement('script');
      s.src = API.replace('/api/push/', '/push-sounds.js');
      s.onload = function () { ok(window.gfSounds); };
      s.onerror = function () { loading = null; no(new Error('push-sounds.js')); };
      document.head.appendChild(s);
    }));
  }
  function chosen(S) { var m = /(?:^|; )gf_snd=(\w+)/.exec(document.cookie); return m && S.all[m[1]] ? m[1] : S.def; }
  function wake() { ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); return ctx.resume(); }
  function ring() {
    return sounds().then(function (S) {
      // בלי נגיעה קודמת בדף הדפדפן לא נותן להשמיע, ו-resume מחכה לנצח
      return Promise.race([wake(), new Promise(function (r) { setTimeout(r, 250); })]).then(function () {
        if (ctx.state !== 'running') { return false; }
        S.play(ctx, chosen(S));
        return true;
      });
    });
  }
  function picker(el) {
    var S = window.gfSounds;
    if (!S || !isApp() || !state || !state.me || !state.on || el.closest('.pqm') || Object.keys(S.all).length < 2) { return; }
    var l = document.createElement('label'), pick = document.createElement('select'), small = document.createElement('small');
    l.className = 'gfp-snd';
    l.textContent = '🎵 צליל ';
    Object.keys(S.all).forEach(function (id) { pick.add(new Option(S.all[id].name, id, false, id === chosen(S))); });
    small.textContent = 'נשמע כשהאפליקציה פתוחה. כשהיא סגורה נשמע צליל ההתראות של הטלפון.';
    pick.addEventListener('change', function () { cookie('gf_snd', pick.value); ring(); });
    l.appendChild(pick); l.appendChild(small); el.appendChild(l);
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
    if (!state) { return { text: down ? 'אין חיבור לשרת ההתראות כרגע.' : 'טוען…', label: down && 'לנסות שוב', act: again }; }
    if (!state.me) { return { text: 'כדי לקבל התראות והודעות SMS, התחברו לאתר.' }; }
    if (!state.on) { return { text: 'כבוי: בלי התראות ובלי SMS. ההודעות מחכות לך באתר.' }; }
    var phone = IOS || ANDROID, bySms = state.sms ? 'הודעות חשובות מגיעות אליך ב-SMS.' : 'כדי לקבל הודעות חשובות ב-SMS, הוסיפו נייד בפרופיל.';
    if (on) { return { text: 'ההתראות מגיעות למכשיר הזה' + (phone ? ', במקום SMS.' : '.') }; }
    if (CAN && Notification.permission === 'denied' && (isApp() || !state.app)) {
      return { text: 'ההתראות חסומות במכשיר הזה. כדי לפתוח: ' + (IOS ? 'הגדרות האייפון ← התראות ← שם האפליקציה ← אישור.' : ANDROID && isApp() ? 'לחיצה ארוכה על אייקון האפליקציה ← פרטים ← התראות ← הפעלה.' : 'לחצו על הסמל שליד כתובת האתר ← הרשאות ← התראות ← אישור.') + (state.app ? '' : ' ' + bySms) };
    }
    if (CAN && isApp()) { return { text: 'נשאר רק לאשר את ההתראות במכשיר הזה.', label: 'אישור', act: turnOn }; }
    if (IOS && isApp()) { return { text: 'כדי לקבל התראות צריך לעדכן את האייפון לגרסה 16.4 ומעלה (הגדרות ← כללי ← עדכון תוכנה). ' + bySms }; }
    if (state.app) { return { text: 'ההתראות מגיעות לאפליקציה בטלפון שלך, במקום SMS.' }; }
    return { text: bySms + ' התקנתם את האתר כאפליקציה בטלפון? תגיע התראה במקום SMS.' };
  }
  function draw(n) {
    if (n !== undefined) { note = n; }
    var s = note || status();
    document.querySelectorAll('gf-push').forEach(function (el) {
      var had = el.contains(document.activeElement);
      el.textContent = '';
      var t = document.createElement('span'), b = document.createElement('b'), small = document.createElement('small');
      b.textContent = '🔔 התראות ו-SMS';
      small.textContent = s.text;
      small.setAttribute('role', 'status');
      t.appendChild(b); t.appendChild(small); el.appendChild(t);
      if (s.label) { el.appendChild(button(s.label, s.act)); }
      if (state && state.me) {
        var sw = button('', state.on ? turnOff : turnOn);
        sw.className = 'gfp-sw';
        sw.setAttribute('role', 'switch');
        sw.setAttribute('aria-checked', String(!!state.on));
        sw.setAttribute('aria-label', 'התראות ו-SMS');
        sw.disabled = busy;
        el.appendChild(sw);
        if (had && !busy) { sw.focus(); }
      }
      picker(el);
    });
  }

  function card(text, label, act, no) {
    var old = document.getElementById('gfPushAsk'), box = document.createElement('div'), t = document.createElement('div');
    if (old) { old.remove(); }
    box.id = 'gfPushAsk';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'התראות לטלפון');
    t.textContent = text;
    box.appendChild(t);
    box.appendChild(button(label, function () { box.remove(); act(); }));
    box.appendChild(button(no, function () { box.remove(); }, true));
    document.body.appendChild(box);
  }
  // הדפדפן מרשה לבקש אישור רק מתוך נגיעה, ולכן מחכים לנגיעה הראשונה באפליקציה
  function firstTap(e) {
    if (e.target.closest && e.target.closest('gf-push')) { return; }
    document.removeEventListener('click', firstTap, true);
    if (Notification.permission === 'default' && state && state.me && state.on) { turnOn(); }
  }

  function clear() {
    if (navigator.clearAppBadge) { navigator.clearAppBadge().catch(function () { /* לא מותקן */ }); }
    navigator.serviceWorker.getRegistration('/').then(function (reg) { return reg ? reg.getNotifications() : []; }).then(function (all) { all.forEach(function (n) { n.close(); }); }).catch(function () { /* אין מה לנקות */ });
  }
  // בטעינה, ובכל חזרה לאפליקציה: מי מחובר עכשיו, ומה צריך לעשות
  function check() {
    if (document.visibilityState !== 'visible' || Date.now() - asked < 60000) { return; }
    asked = Date.now();
    if (CAN) { clear(); }
    var granted = CAN && Notification.permission === 'granted', phoneApp = CAN && isApp() && (IOS || ANDROID);
    // גולש רגיל בדפדפן: אף בקשה לשרת
    if (!granted && !phoneApp && !document.querySelector('gf-push')) { return; }
    load().then(function (s) {
      if (busy) { return; }
      if (granted && s.me && s.on && !get('gfPushOff')) { return link(false).then(function () { on = true; }); }
      on = false;
      if (CAN && !s.me && get('gfPush')) { return unlink(); }
      if (phoneApp && s.me && s.on && Notification.permission === 'default' && Date.now() > +get('gfPushAsk')) { document.addEventListener('click', firstTap, true); }
    }).then(function () {
      if (!busy) { draw(); }
      if (on || (isApp() && state.me && state.on)) { sounds().then(function () { if (!busy) { draw(); } }).catch(function () { /* בלי הצליל שלנו, של המכשיר */ }); }
    }).catch(function (e) { window.console.log('gfPush', e); down = true; if (!busy) { draw(); } });
  }

  function again() { asked = 0; down = false; draw(); check(); }

  var css = document.createElement('style');
  css.textContent = 'gf-push{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:8px 12px;border:1px solid rgba(128,140,160,.45);border-radius:10px;font-size:14px;line-height:1.4;direction:rtl;text-align:right}'
    + 'gf-push b,gf-push small{display:block}gf-push small{font-size:.88em;opacity:.85}'
    + '.gfp-snd{flex:1 1 100%;padding-top:8px;border-top:1px solid rgba(128,140,160,.3)}.gfp-snd select{min-height:40px;padding:4px 10px;border:1px solid currentColor;border-radius:8px;font:inherit;color:#1e293b;background:#f4f1ea}'
    + '.gfp-sw{flex:none;position:relative;width:52px;height:44px;padding:0;border:0;background:none;cursor:pointer}.gfp-sw:disabled{opacity:.5;cursor:default}'
    + '.gfp-sw::before{content:"";position:absolute;inset:8px 0;border-radius:14px;background:#8a94a0;transition:background .15s}.gfp-sw[aria-checked=true]::before{background:#1f9d63}'
    + '.gfp-sw::after{content:"";position:absolute;top:11px;right:3px;width:22px;height:22px;border-radius:50%;background:#f4f1ea;transition:right .15s}.gfp-sw[aria-checked=true]::after{right:27px}'
    + 'gf-push:empty{display:none}gf-push span{flex:1 1 130px;min-width:0}'
    + '#gfPushAsk{position:fixed;z-index:2147483000;left:10px;right:10px;bottom:calc(76px + env(safe-area-inset-bottom));max-width:440px;margin:0 auto;padding:12px 14px;direction:rtl;text-align:right;font-size:15px;line-height:1.4;color:#e8eef5;background:#1b222b;border:1px solid #6fd3ff;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.55)}'
    + '.gfp-btn{flex:none;min-height:40px;min-width:92px;padding:6px 14px;border:0;border-radius:8px;font:inherit;font-weight:700;cursor:pointer;color:#06202c;background:#6fd3ff}'
    + '.gfp-btn.gfp-quiet{color:inherit;background:transparent;border:1px solid currentColor;font-weight:400}#gfPushAsk .gfp-btn{margin:10px 0 0 8px}';
  document.head.appendChild(css);
  // הדף האישי נפתח גם בלי טעינה מחדש (SvelteKit): הרכיב מצייר את עצמו כשהוא נכנס לדף
  customElements.define('gf-push', class extends HTMLElement { connectedCallback() { draw(); if (!state || !state.me) { asked = 0; check(); } } });
  if (CAN) {
    document.addEventListener('click', function () { if (on) { wake(); } }, { once: true });
    navigator.serviceWorker.addEventListener('message', function (e) {
      if (e.data !== 'gf-sound' || !e.ports[0]) { return; }
      ring().catch(function () { return false; }).then(function (ok) { e.ports[0].postMessage(ok); });
    });
    navigator.serviceWorker.startMessages();
  }
  document.addEventListener('visibilitychange', check);
  if (document.readyState === 'complete') { check(); } else { window.addEventListener('load', check); }
})();
