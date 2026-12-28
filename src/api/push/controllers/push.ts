/**
 * רישום מכשירים להתראות, לכל אתרי הרשת (public/push-client.js). השליחה: utils/pushInbox.ts.
 * מכשיר נרשם על מי שמחובר בעוגייה המשותפת, ועל האתר שממנו באה הבקשה (Origin, לא מה שהדפדפן כתב).
 */
import { currentUser } from '../../../utils/cookieUser';
import { reachOf } from '../../../utils/phoneNotice';
import { NETWORK_SITES, deliver, pushKeys } from '../../../utils/pushInbox';
import { toMobileE164 } from '../../../utils/sms';
import { networkHost, onPhone, validDevice, type PushDevice } from '../../../utils/webPush';

const SUB = 'api::push-subscription.push-subscription';
const MAX_DEVICES = 60; // 15 אתרים בכמה מכשירים

const say = (ctx: any, status: number, body: Record<string, unknown>) => {
  ctx.status = status;
  ctx.set('Cache-Control', 'private, no-store');
  ctx.body = body;
};

/** האתר השולח; '' = לא אתר של הרשת, או טופס זר שאין לו את הכותרת (היא כופה preflight, וה-CORS עוצר) */
const siteOf = (ctx: any): string =>
  ctx.request.header?.['x-requested-with'] === 'gf-push' ? networkHost(ctx.request.header?.origin) : '';

export default {
  /**
   * GET /push/state — המפתח הציבורי, ומי מחובר (כדי לזהות החלפת חשבון והתנתקות).
   * on: המתג "התראות ו-SMS"; app: יש טלפון שמקבל התראות; sms: יש נייד בפרופיל
   */
  async state(ctx: any) {
    const user = await currentUser(ctx);
    ctx.set('Vary', 'Origin, Cookie');
    const reach = user ? await reachOf([user]) : null;
    say(ctx, 200, { key: pushKeys().publicKey, me: user ? user.id : 0, on: !reach?.off, app: !!reach?.devices.some(onPhone), sms: !!toMobileE164(user?.phone) });
  },

  /** POST /push/pref { on } — המתג בפרופיל, לכל האתרים ולכל המכשירים. כבוי = בלי התראות ובלי SMS */
  async pref(ctx: any) {
    if (!siteOf(ctx)) return say(ctx, 403, { msg: 'הבקשה לא הגיעה מאתר של הרשת.' });
    const user = await currentUser(ctx);
    if (!user) return say(ctx, 401, { msg: 'כדי לשנות את ההתראות, התחברו לאתר.' });
    const on = (ctx.request.body as any)?.on;
    if (typeof on !== 'boolean') return say(ctx, 400, { msg: 'הבקשה לא תקינה. רעננו את הדף ונסו שוב.' });
    const { ids } = await reachOf([user]);
    await strapi.db.query('plugin::users-permissions.user').updateMany({ where: { id: { $in: ids } }, data: { alerts_off: !on } });
    strapi.log.info(`[push] user ${user.id} turned alerts and SMS ${on ? 'on' : 'off'}`);
    say(ctx, 200, { ok: true });
  },

  /** POST /push/on { endpoint, p256dh, auth, device, hello } */
  async on(ctx: any) {
    const site = siteOf(ctx);
    if (!site) return say(ctx, 403, { msg: 'הבקשה לא הגיעה מאתר של הרשת.' });
    const user = await currentUser(ctx);
    if (!user) return say(ctx, 401, { msg: 'כדי לקבל התראות לטלפון, התחברו לאתר.' });
    const b = (ctx.request.body ?? {}) as Record<string, unknown>;
    const dev = { endpoint: b.endpoint, p256dh: b.p256dh, auth: b.auth } as PushDevice;
    if (!validDevice(dev)) return say(ctx, 400, { msg: 'הדפדפן הזה לא נתן כתובת להתראות. נסו ב-Chrome או ב-Edge.' });

    const data = {
      ...dev,
      user_id: String(user.id),
      site,
      device_id: String(b.device ?? '').replace(/[^\w-]/g, '').slice(0, 60),
      user_agent: String(ctx.request.header?.['user-agent'] ?? '').slice(0, 250),
    };
    const q = strapi.db.query(SUB);
    const old = await q.findMany({ where: { endpoint: dev.endpoint }, select: ['id'] });
    const row = old.length ? await q.update({ where: { id: old[0].id }, data }) : await q.create({ data });
    const mine = await q.findMany({ where: { user_id: data.user_id }, select: ['id'], orderBy: { updatedAt: 'desc' } });
    const extra = [...old.slice(1), ...mine.slice(MAX_DEVICES)].map((r: { id: number }) => r.id);
    if (extra.length) await q.deleteMany({ where: { id: { $in: extra } } });

    if (b.hello) {
      await deliver([row], { title: NETWORK_SITES[site] ?? 'יוצאים לחירות', body: 'ההתראות פועלות. מעכשיו הודעות חדשות יגיעו לכאן.', url: `https://${site}/`, tag: 'gf-hello' });
    }
    say(ctx, 200, { ok: true });
  },

  /** POST /push/off { endpoint } — מי שמחזיק בכתובת הסודית של המכשיר רשאי לבטל אותו, גם אחרי התנתקות */
  async off(ctx: any) {
    if (!siteOf(ctx)) return say(ctx, 403, { msg: 'הבקשה לא הגיעה מאתר של הרשת.' });
    const endpoint = String((ctx.request.body as any)?.endpoint ?? '');
    if (endpoint) await strapi.db.query(SUB).deleteMany({ where: { endpoint } });
    say(ctx, 200, { ok: true });
  },

  /** POST /push/fail { why } — הפעלה שנכשלה בדפדפן נרשמת ביומן */
  async fail(ctx: any) {
    const site = siteOf(ctx);
    const user = site ? await currentUser(ctx) : null;
    if (user) strapi.log.warn(`[push] turn-on failed, user ${user.id} (${site}): ${String((ctx.request.body as any)?.why ?? '').replace(/\s+/g, ' ').slice(0, 200)} | ${String(ctx.request.header?.['user-agent'] ?? '').slice(0, 160)}`);
    say(ctx, 200, { ok: true });
  },
};
