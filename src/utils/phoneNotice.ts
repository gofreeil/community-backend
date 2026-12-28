/**
 * הודעה יזומה לנייד, לכל אתרי הרשת: המתג "התראות ו-SMS" שבפרופיל (alerts_off) ומי שיש לו אפליקציה.
 *   - המתג כבוי: לא יוצא כלום, לא SMS ולא התראה. ההודעה מחכה בתיבה באתר.
 *   - יש לו אפליקציה בטלפון שמקבלת התראות: התראה במקום SMS.
 *   - אחרת: SMS.
 * לא עובר כאן: קוד כניסה (phoneOtp) והזמנה של חבר (external-sso/invite), שהאדם עצמו ביקש או שעוד אין לו חשבון.
 */
import { extractLink } from './adminSms';
import { deliver } from './pushInbox';
import { sendSms, toMobileE164 } from './sms';
import { networkHost, onPhone, pickDevices, type PushDevice } from './webPush';

const SUB = 'api::push-subscription.push-subscription';
const USER = 'plugin::users-permissions.user';

interface Account { id: number; email?: string | null; phone?: string | null; alerts_off?: boolean | null }
const FIELDS = ['id', 'email', 'phone', 'alerts_off'];

/** כל החשבונות של אותו אדם (אותו אימייל), והמכשירים שלהם. off = כיבה את המתג באחד מהם */
export async function reachOf(owners: { id: number; email?: string | null }[]): Promise<{ ids: number[]; off: boolean; devices: PushDevice[] }> {
  if (!owners.length) return { ids: [], off: false, devices: [] };
  const rows = (await strapi.db.query(USER).findMany({
    where: { blocked: { $ne: true }, $or: [{ id: { $in: owners.map((o) => o.id) } }, ...owners.filter((o) => o.email).map((o) => ({ email: { $eqi: o.email } }))] },
    select: FIELDS,
  })) as Account[];
  const ids = rows.map((r) => r.id);
  const devices = ids.length ? ((await strapi.db.query(SUB).findMany({ where: { user_id: { $in: ids.map(String) } } })) as PushDevice[]) : [];
  return { ids, off: rows.some((r) => r.alerts_off === true), devices };
}

/** הניידים שמורים בכל מיני צורות (050-1234567, 972...), ולכן משווים אחרי נרמול */
async function phoneOwners(e164: string): Promise<Account[]> {
  const rows = (await strapi.db.query(USER).findMany({ where: { phone: { $endsWith: e164.slice(-3) } }, select: FIELDS })) as Account[];
  return rows.filter((u) => toMobileE164(u.phone) === e164);
}

/** inbox: אותה הודעה נכתבת גם לתיבה, ומשם כבר יוצאת התראה. זורק רק כשה-SMS עצמו נכשל. */
export async function sendNotice(to: string, text: string, opts: { inbox?: boolean } = {}): Promise<'sms' | 'push' | 'off'> {
  const { off, devices } = await reachOf(await phoneOwners(to));
  if (off) return 'off';
  const phones = devices.filter(onPhone);
  if (phones.length) {
    if (opts.inbox) return 'push';
    const link = extractLink(text, '') ?? '';
    const url = networkHost(link) ? link : 'https://gofreeil.com/';
    const sent = await deliver(pickDevices(phones, networkHost(url)), {
      title: 'יוצאים לחירות', body: text.replace(link, '').trim().slice(0, 400), url, tag: `gf-n${Date.now()}`,
    });
    if (sent) return 'push';
  }
  await sendSms(to, text);
  return 'sms';
}
