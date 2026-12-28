// התראות לטלפון, מקצה לקצה בלי לגעת בייצור: Strapi מקומי על SQLite זמני, אתר מדומה של הרשת ב-HTTPS מקומי, ו-Edge אמיתי
// שנרשם אצל שירות ההתראות של מיקרוסופט. הודעה נכנסת לתיבה ומגיעה לדפדפן.
//   1. מריצים Strapi: DATABASE_CLIENT=sqlite DATABASE_FILENAME=.tmp/pushtest.db HOST=127.0.0.1 PORT=1455 JWT_SECRET=local-test-secret
//      SMSGATE_LOGIN=x SMSGATE_PASSWORD=x NODE_OPTIONS="--require ./tests/sms-stub.cjs" SMS_STUB=.tmp/sms.log
//      (ה-stub עוצר כל SMS אמיתי וכותב אותו לקובץ) (+ APP_KEYS, API_TOKEN_SALT, ADMIN_JWT_SECRET, TRANSFER_TOKEN_SALT) npx strapi start (API_TOKEN_SALT=x1)
//   2. NODE_PATH=<תיקייה עם puppeteer-core> node tests/push.e2e.cjs <תיקיית צילומים ותעודה: key.pem, cert.pem>
const https = require('https'), http = require('http'), fs = require('fs'), crypto = require('crypto'), path = require('path');
const puppeteer = require('puppeteer-core');
const Database = require('better-sqlite3');
const jwt = require('jsonwebtoken');
const OUT = process.argv[2], STRAPI = 1455, PORT = 8743, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DB = path.join(__dirname, '..', process.env.DATABASE_FILENAME || '.tmp/pushtest.db');
let bad = 0;
const ok = (c, m, x) => { bad += c ? 0 : 1; console.log((c ? 'ok   ' : 'FAIL ') + m + (x === undefined ? '' : ' ' + JSON.stringify(x))); };
const until = async (f, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) { const v = await f(); if (v) return v; } return null; };

const db = new Database(DB);
const now = () => Date.now();
function user(email) {
  const old = db.prepare('select id from up_users where email = ?').get(email);
  if (old) return old.id;
  return db.prepare("insert into up_users (document_id, username, email, provider, confirmed, blocked, external_id, created_at, updated_at, published_at) values (?,?,?,'local',1,0,?,?,?,?)").run('doc' + email, email, email, 'ext-' + email, now(), now(), now()).lastInsertRowid;
}
// טוקן שרת, כמו שהאתרים כותבים איתו (Strapi שומר רק גיבוב)
const API = crypto.randomBytes(32).toString('hex');
db.prepare("insert into strapi_api_tokens (document_id, name, description, type, access_key, created_at, updated_at, published_at) values (?,?,'','full-access',?,?,?,?)")
  .run('t' + API.slice(0, 20), 'push-test-' + now(), crypto.createHmac('sha512', process.env.API_TOKEN_SALT || 'x1').update(API).digest('hex'), now(), now(), now());
const PAGE = `<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>t</title>
<body style="margin:0;background:#101820;color:#fff;font-family:Arial"><div style="padding:12px"><h3>הפרופיל שלי</h3><gf-push></gf-push></div>
<script defer src="https://api.gofreeil.com:${PORT}/push-client.js"></script></body></html>`;
const server = https.createServer({ key: fs.readFileSync(path.join(OUT, 'key.pem')), cert: fs.readFileSync(path.join(OUT, 'cert.pem')) }, (req, res) => {
  if (req.headers.host.startsWith('api.')) {
    // Strapi מכיר רק את הכתובות האמיתיות, בלי הפורט של הבדיקה
    const headers = { ...req.headers };
    if (headers.origin) headers.origin = headers.origin.replace(':' + PORT, '');
    const p = http.request({ port: STRAPI, host: '127.0.0.1', path: req.url, method: req.method, headers }, (r) => {
      const h = { ...r.headers };
      if (h['access-control-allow-origin']) h['access-control-allow-origin'] = req.headers.origin;
      res.writeHead(r.statusCode, h); r.pipe(res);
    });
    p.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(p); return;
  }
  if (req.url === '/sw.js') { res.setHeader('Content-Type', 'application/javascript'); res.end(`self.GF_ICON='/icon.png';importScripts('https://api.gofreeil.com:${PORT}/push-sw.js');`); return; }
  res.setHeader('Content-Type', 'text/html'); res.end(PAGE);
});
const post = (p, body, headers) => fetch(`http://127.0.0.1:${STRAPI}/api/push/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.text() }));

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const uid = user('push-test@example.com'), other = user('push-other@example.com');
  db.exec('delete from push_subscriptions');
  const SMS = path.join(__dirname, '..', '.tmp/sms.log'), smsLog = () => (fs.existsSync(SMS) ? fs.readFileSync(SMS, 'utf8').trim().split('\n').filter(Boolean) : []);
  fs.rmSync(SMS, { force: true });
  db.prepare("update up_users set phone = '050-123-4567', alerts_off = 0, app_role = 'user' where id = ?").run(uid);
  db.prepare("update up_users set phone = null, alerts_off = 0 where id = ?").run(other);
  const off = () => db.prepare('select alerts_off from up_users where id = ?').get(uid).alerts_off;
  const sms = (message, extra) => fetch(`http://127.0.0.1:${STRAPI}/api/admin/sms/send`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + API }, body: JSON.stringify({ message, recipients: [{ phone: '0501234567' }], ...extra }) }).then((r) => r.json());
  const token = (id) => jwt.sign({ id }, 'local-test-secret', { expiresIn: '1h' });
  const net = { Origin: 'https://singles.gofreeil.com', 'X-Requested-With': 'gf-push' };
  ok((await post('on', {}, net)).status === 401, 'guest is told to sign in');
  ok((await post('on', {}, { ...net, Origin: 'https://evil.com', Authorization: 'Bearer ' + token(uid) })).status === 403, 'foreign site refused');
  ok((await post('on', {}, { Origin: net.Origin, Authorization: 'Bearer ' + token(uid) })).status === 403, 'plain form without the header refused');
  ok((await post('on', { endpoint: 'https://127.0.0.1/x', p256dh: 'a', auth: 'b' }, { ...net, Authorization: 'Bearer ' + token(uid) })).status === 400, 'a made-up address refused');

  const browser = await puppeteer.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, userDataDir: path.join(OUT, 'edge-' + Date.now()),
    args: ['--no-first-run', '--ignore-certificate-errors', '--mute-audio', `--host-resolver-rules=MAP *.gofreeil.com 127.0.0.1`] });
  try {
    const cookie = (id) => ({ name: 'gofreeil-auth', value: token(id), domain: '.gofreeil.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' });
    const ctx = browser.defaultBrowserContext(), errors = [];
    const open = async (site) => { const p = await browser.newPage(); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (/gfPush|CORS|error/i.test(m.text())) errors.push(m.text()); }); await p.goto(`https://${site}.gofreeil.com:${PORT}/`, { waitUntil: 'load' }); return p; };
    const text = (p) => p.$eval('gf-push', (e) => e.textContent);
    const rows = () => db.prepare('select * from push_subscriptions order by id').all();
    const shown = (p) => p.evaluate(async () => (await (await navigator.serviceWorker.getRegistration('/')).getNotifications()).map((n) => ({ title: n.title, body: n.body, url: n.data.url })));

    let page = await open('singles');
    ok(await until(async () => /התחברו/.test(await text(page))), 'guest sees why', await text(page));
    await page.close();
    await browser.setCookie(cookie(uid));
    for (const s of ['singles', 'community']) await ctx.overridePermissions(`https://${s}.gofreeil.com:${PORT}`, ['notifications']);

    page = await open('singles');
    ok(await until(() => rows().length === 1), 'permission already given: the device registers by itself', errors);
    ok(rows()[0]?.site === 'singles.gofreeil.com' && rows()[0]?.user_id === String(uid) && /^[0-9a-f]{24}$/.test(rows()[0]?.device_id), 'stored with the site, the user and the device');
    ok(await until(async () => /מגיעות למכשיר/.test(await text(page))), 'the row says it is on');
    const second = await open('community');
    ok(await until(() => rows().length === 2) && rows()[0].device_id === rows()[1].device_id, 'a second app of the network on the same device shares its id');

    // הודעה דרך ה-API, כמו שהאתרים כותבים, עם טוקן שרת זמני
    const send = (extra) => fetch(`http://127.0.0.1:${STRAPI}/api/items`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + API }, body: JSON.stringify({ data: { category: 'message', label: 'יש לך התאמה חדשה', description: 'x', user_id: 'ext-push-test@example.com', status1: 'active', publishedAt: new Date().toISOString(), ...extra } }) }).then((r) => r.status);
    const t0 = Date.now();
    ok((await send({ extra_fields: { link: '/matches', site_url: 'https://singles.gofreeil.com', site_name: 'פנויים פנויות' } })) < 300, 'inbox message created');
    const got = await until(async () => { const s = await shown(page); return s.length && s; });
    ok(got?.length === 1 && got[0].title === 'פנויים פנויות' && got[0].body === 'יש לך התאמה חדשה' && got[0].url === 'https://singles.gofreeil.com/matches', `arrived in the browser after ${Date.now() - t0}ms, once`, got);
    await sleep(2500);
    ok((await shown(second)).length === 0 && (await shown(page)).length === 1, 'the other app on the same device stays quiet');

    await send({ user_id: 'ext-push-other@example.com' });
    await send({ extra_fields: { read: true } });
    await sleep(3000);
    ok((await shown(page)).length + (await shown(second)).length === 1, 'someone else\'s message and an already-read one do not arrive');

    // התראת מערכת מאתר אחר (messages) עוברת דרך התיבה
    ok((await fetch(`http://127.0.0.1:${STRAPI}/api/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + API }, body: JSON.stringify({ data: { receiver: uid, content: 'המודעה אושרה\nhttps://community.gofreeil.com/profile#my-ads', read: false } }) })).status < 300, 'network message created');
    const net2 = await until(async () => { const s = await shown(second); return s.length && s; });
    ok(net2?.[0].body === 'המודעה אושרה' && net2[0].url === 'https://community.gofreeil.com/profile#my-ads', 'an alert of another site arrives with its own link', net2);

    // SMS: מחשב לא מחליף אותו, טלפון עם האפליקציה כן
    ok((await sms('בדיקה 1')).results?.[0].ok && smsLog().length === 1, 'alerts only on a computer: the SMS still goes out', smsLog());
    const ua = db.prepare('select user_agent from push_subscriptions limit 1').get().user_agent;
    db.prepare("update push_subscriptions set user_agent = 'Mozilla/5.0 (Linux; Android 14; Pixel 8)'").run();
    ok((await sms('יש לך תשובה:\nhttps://singles.gofreeil.com/x')).results?.[0].ok && smsLog().length === 1, 'the app is on the phone: no SMS');
    const inst = await until(async () => (await shown(page)).find((n) => n.body === 'יש לך תשובה:'));
    ok(inst?.url === 'https://singles.gofreeil.com/x', 'the same text came as an alert instead', inst);
    await sms('כבר בתיבה', { inbox: true }); await sleep(2000);
    ok(smsLog().length === 1 && !(await shown(page)).some((n) => /כבר בתיבה/.test(n.body)), 'a message that is also in the inbox does not ring twice');
    db.prepare("update up_users set app_role = 'super_admin' where id = ?").run(uid);
    await send({ category: 'admin_alert', label: 'התראת ניהול א' }); await sleep(1500);
    ok(smsLog().length === 1, 'admin with the app: no SMS');
    db.prepare('update push_subscriptions set user_agent = ?').run(ua);
    await send({ category: 'admin_alert', label: 'התראת ניהול ב' });
    ok(await until(() => smsLog().length === 2), 'admin without the app: SMS');

    await page.bringToFront(); // בלשונית שברקע הסקריפט ממתין
    const flip = (p) => p.evaluate(() => document.querySelector('gf-push [role=switch]').click());
    const isOn = (p) => p.$eval('gf-push [role=switch]', (e) => e.getAttribute('aria-checked'));
    ok(await isOn(page) === 'true', 'the switch is on by default');
    await flip(page);
    ok(await until(() => off() === 1), 'switch off is saved on the account');
    const before = (await shown(page)).length;
    await send({ label: 'לא אמור להגיע', category: 'admin_alert' });
    const r3 = await sms('לא אמור לצאת'); await sleep(2500);
    ok(r3.results?.[0].ok === false && smsLog().length === 2 && (await shown(page)).length === before, 'off: no alert and no SMS', [r3, smsLog().length]);
    await page.reload();
    ok(await until(async () => (await page.$('gf-push [role=switch]')) && (await isOn(page)) === 'false' && /בלי SMS/.test(await text(page))), 'stays off after a reload', await text(page));
    await flip(page);
    ok(await until(() => off() === 0), 'switch on again');
    db.prepare("update up_users set app_role = 'user' where id = ?").run(uid);
    ok(await until(async () => (await shown(page)).some((n) => /ההתראות פועלות/.test(n.body))), 'the first alert says it works');
    await browser.setCookie(cookie(other));
    await page.reload();
    ok(await until(() => rows().some((r) => r.site === 'singles.gofreeil.com' && r.user_id === String(other))), 'another account signed in: the device moves to it');
    await browser.setCookie({ ...cookie(uid), value: '', expires: 1 });
    await page.reload();
    ok(await until(() => !rows().some((r) => r.site === 'singles.gofreeil.com')), 'signed out: alerts stop');
    // הצליל: האתר פתוח ונגעו בו = הצליל שלנו וההתראה שקטה
    await browser.setCookie(cookie(uid));
    await page.reload();
    ok(await until(() => page.evaluate(() => !!window.gfSounds)), 'the sounds are loaded');
    await page.evaluate(() => { window.__rang = []; const p = window.gfSounds.play; window.gfSounds.play = (c, id) => { window.__rang.push(id); return p(c, id); }; });
    await page.click('h3');
    await send({ label: 'עם צליל', extra_fields: { link: '/x', site_url: 'https://singles.gofreeil.com' } });
    const loud = await until(() => page.evaluate(async () => (await (await navigator.serviceWorker.getRegistration('/')).getNotifications()).filter((n) => n.body === 'עם צליל').map((n) => n.silent)[0] ?? null));
    ok(loud === true && await page.evaluate(() => window.__rang[0] === window.gfSounds.def && window.__rang.length === 1), 'site open: our sound once, and the alert itself is silent', loud);
    ok(errors.length === 0, 'no errors in the page', errors);

    // הטלפון המדומה: אפליקציה מותקנת, 390, מגע
    const phone = async (name, o, f) => {
      const c = await browser.createBrowserContext(), p = await c.newPage();
      await c.setCookie(cookie(uid));
      await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
      await p.setUserAgent(o.ua || 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36');
      await p.evaluateOnNewDocument((o) => {
        const mm = window.matchMedia.bind(window);
        if (o.app) window.matchMedia = (q) => (/display-mode: standalone/.test(q) ? { matches: true } : mm(q));
        if (o.none) { delete window.PushManager; return; }
        let perm = o.permission || 'default';
        Object.defineProperty(Notification, 'permission', { get: () => perm });
        Notification.requestPermission = async () => { window.__asked = (window.__asked || 0) + 1; perm = o.answer || 'granted'; return perm; };
        PushManager.prototype.subscribe = async () => { if (o.breaks) throw new DOMException('no service', 'AbortError'); return null; };
      }, o);
      await p.goto(`https://singles.gofreeil.com:${PORT}/`, { waitUntil: 'load' }); await sleep(5200);
      try { await f(p); } catch (e) { ok(false, name + ' ' + e.message); }
      await p.screenshot({ path: path.join(OUT, name + '.png') }); await c.close();
    };
    await Promise.all([
      phone('app', { app: true }, async (p) => {
        const b = await p.$eval('gf-push', (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, btn: Math.min(...[...e.querySelectorAll('button')].map((x) => x.offsetHeight)), wide: document.documentElement.scrollWidth }; });
        ok(!(await p.$('#gfPushAsk')) && b.l >= 0 && b.r <= 390 && b.btn >= 40 && b.wide <= 390, 'installed app: no question of ours, the row fits', b);
        ok(await p.evaluate(() => window.__asked || 0) === 0, 'nothing is asked before a touch');
        await p.tap('h3'); await sleep(300);
        ok(await p.evaluate(() => window.__asked) === 1, 'the first touch asks the phone itself, once');
        ok(await until(() => p.$('.gfp-snd select')), 'installed app: the sound can be changed');
        const ids = await p.$$eval('.gfp-snd option', (o) => o.map((x) => x.value));
        await p.select('.gfp-snd select', ids[1]);
        ok(await p.evaluate((id) => document.cookie.includes('gf_snd=' + id), ids[1]), 'the choice is kept');
      }),
      phone('refused', { app: true, answer: 'default' }, async (p) => {
        await p.tap('h3'); await sleep(300); await p.reload(); await sleep(2500); await p.tap('h3'); await sleep(300);
        ok(!(await p.evaluate(() => window.__asked)) && /נשאר רק לאשר/.test(await text(p)), 'dismissed: not asked again, the row still offers it', await text(p));
      }),
      phone('tab', {}, async (p) => { await p.tap('h3'); await sleep(300); ok(!(await p.evaluate(() => window.__asked)) && /ב-SMS/.test(await text(p)) && await isOn(p) === 'true', 'browser tab: on, by SMS, never asks', await text(p)); }),
      phone('blocked', { app: true, permission: 'denied' }, async (p) => { ok(/חסומות/.test(await text(p)) && !(await p.$('#gfPushAsk')), 'blocked: explained'); }),
      phone('broken', { app: true, breaks: true }, async (p) => { await p.tap('h3'); await sleep(1500); ok(/לא ענה/.test(await text(p)) && /לנסות שוב/.test(await text(p)), 'a failed turn-on is explained'); }),
      phone('iphone', { none: true, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' }, async (p) => { ok(/כאפליקציה/.test(await text(p)) && await isOn(p) === 'true', 'iPhone in Safari: on, by SMS, told about the app'); }),
    ]);
  } finally { await browser.close(); server.close(); db.close(); }
  console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
