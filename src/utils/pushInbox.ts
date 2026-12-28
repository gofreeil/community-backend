/**
 * כל הודעה שנכנסת לתיבה המשותפת (items: message / admin_alert) יוצאת גם כהתראה לטלפון של הנמען,
 * באפליקציות של אתרי הרשת שהוא התקין והפעיל בהן התראות. נקרא מ-lifecycle של item; ההודעות של שאר
 * האתרים מגיעות לשם דרך ההעתקה של message. הרישום של מכשירים: api/push.
 */
import { resolveUser } from './adminSms';
import { networkHost, pickDevices, sendPush, vapidKeys, type PushDevice, type PushPayload } from './webPush';

const SUB = 'api::push-subscription.push-subscription';
const USER = 'plugin::users-permissions.user';
const DEDUPE_MS = 10 * 60_000;

export const NETWORK_SITES: Record<string, string> = {
  'gofreeil.com': 'יוצאים לחירות',
  'community.gofreeil.com': 'קהילה בשכונה',
  'singles.gofreeil.com': 'פנויים פנויות',
  'avedot.gofreeil.com': 'פינת האבדות',
  'gemach.gofreeil.com': 'הגמ"ח הארצי',
  'rating.gofreeil.com': 'דירוג ציבורי',
  'experts.gofreeil.com': 'המומחים של העם',
  'groups.gofreeil.com': 'רכישות קבוצתיות',
  'investors.gofreeil.com': 'קבוצת המשקיעים',
  'shop.gofreeil.com': 'קניון החירות',
  'index.gofreeil.com': 'כשירים, מדריך בעלי מקצוע',
  'referendum.gofreeil.com': 'משאלי העם',
  'criticism.gofreeil.com': 'מבקר רשויות המדינה',
  'chachmim.gofreeil.com': 'חכמי העדה',
  'neighborhoods.gofreeil.com': 'ועדי שכונות',
};

export const pushKeys = () => vapidKeys(String(strapi.config.get('plugin::users-permissions.jwtSecret') ?? ''));

/** שולח למכשירים ומוחק את אלה שביטלו. לא זורק. מחזיר כמה נמסרו. */
export async function deliver(rows: PushDevice[], payload: PushPayload): Promise<number> {
  const keys = pushKeys();
  let sent = 0;
  await Promise.all(rows.map(async (row) => {
    try {
      if ((await sendPush(row, payload, keys)) === true) { sent += 1; return; }
      await strapi.db.query(SUB).delete({ where: { id: row.id } });
    } catch (e) {
      strapi.log.warn(`[push] device ${row.id} (${row.site}): ${(e as { statusCode?: number })?.statusCode ?? ''} ${(e as Error)?.message}`);
    }
  }));
  return sent;
}

// פרסום של item יוצר שתי שורות (טיוטה ומפורסמת), וסימון "נקראה" יוצר עוד אחת: אותו מסמך = התראה אחת
const seen = new Map<string, number>();

export async function pushInbox(msg: { key: string; userId: string; label: string; link: string }): Promise<void> {
  const now = Date.now();
  for (const [k, t] of seen) if (now - t > DEDUPE_MS) seen.delete(k);
  if (seen.has(msg.key)) return;
  seen.set(msg.key, now);

  const user = await resolveUser({ externalId: msg.userId });
  if (!user || user.blocked) return;
  // לאותו אדם יכולים להיות כמה חשבונות באותו אימייל, והמכשיר רשום על זה שהתחבר
  const same = user.email ? await strapi.db.query(USER).findMany({ where: { email: { $eqi: user.email }, blocked: { $ne: true } }, select: ['id'] }) : [];
  const ids = [...new Set([user.id, ...same.map((u: { id: number }) => u.id)])].map(String);
  const rows = (await strapi.db.query(SUB).findMany({ where: { user_id: { $in: ids } } })) as PushDevice[];
  if (!rows.length) return;

  const site = networkHost(msg.link);
  const sent = await deliver(pickDevices(rows, site), {
    title: NETWORK_SITES[site] ?? 'יוצאים לחירות',
    body: msg.label.slice(0, 180),
    url: msg.link,
    tag: `gf-${msg.key}`,
  });
  strapi.log.info(`[push] user ${user.id} (${site}): sent to ${sent} device(s)`);
}
