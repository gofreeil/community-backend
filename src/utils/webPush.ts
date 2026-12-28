/**
 * Web Push לאפליקציות המותקנות של אתרי הרשת: שליחה ישירה ל-Google / Apple / Mozilla / Microsoft, בלי ספק ביניים.
 * קובץ זה לוגיקה טהורה (בלי strapi), כדי שאפשר לבדוק אותו לבד: node --test src/utils/webPush.test.ts
 */
import { createECDH, createHash } from 'node:crypto';
import webpush from 'web-push';

// רק שירותי ההתראות של הדפדפנים: הכתובת מגיעה מהדפדפן, והשרת פונה אליה
const PUSH_HOSTS = /(^|\.)(googleapis\.com|google\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;
const NETWORK_HOST = /^(?:[a-z0-9-]+\.)*gofreeil\.com$/;
const TTL_SEC = 2 * 24 * 60 * 60;

export interface PushDevice {
  id?: number;
  endpoint: string;
  p256dh: string;
  auth: string;
  site?: string | null;
  device_id?: string | null;
  user_agent?: string | null;
  updatedAt?: string | Date | null;
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

/**
 * מפתח השליחה נגזר מסוד ה-JWT: שני מופעי Strapi מגיעים לאותו מפתח בלי תיאום ובלי הגדרה נוספת בשרת.
 * החלפת הסוד מחליפה גם אותו; הדפדפנים נרשמים אז מחדש לבד (push-client.js משווה את המפתח).
 */
export function vapidKeys(secret: string): { publicKey: string; privateKey: string } {
  if (!secret) throw new Error('missing secret');
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(createHash('sha256').update(`gofreeil-web-push:${secret}`).digest());
  // getPrivateKey משמיט אפסים מובילים, ו-web-push דורש 32 בתים בדיוק
  const d = ecdh.getPrivateKey();
  return {
    publicKey: ecdh.getPublicKey().toString('base64url'),
    privateKey: Buffer.concat([Buffer.alloc(32 - d.length), d]).toString('base64url'),
  };
}

export function validDevice(d: { endpoint?: unknown; p256dh?: unknown; auth?: unknown }): boolean {
  if (typeof d.endpoint !== 'string' || typeof d.p256dh !== 'string' || typeof d.auth !== 'string' || d.endpoint.length > 1000) return false;
  try {
    const u = new URL(d.endpoint);
    if (u.protocol !== 'https:' || u.port || u.username || !PUSH_HOSTS.test(u.hostname)) return false;
    if (Buffer.from(d.auth, 'base64url').length !== 16) return false;
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    ecdh.computeSecret(Buffer.from(d.p256dh, 'base64url')); // זורק כשהנקודה לא על העקומה
    return true;
  } catch {
    return false;
  }
}

/** השם של אתר ברשת מתוך כתובת או Origin; '' = לא אתר של הרשת */
export function networkHost(url: unknown): string {
  try {
    const u = new URL(String(url ?? ''));
    return u.protocol === 'https:' && NETWORK_HOST.test(u.hostname) ? u.hostname : '';
  } catch {
    return '';
  }
}

/** מכשיר שהוא טלפון או טאבלט: התראה אליו באה במקום SMS */
export const onPhone = (d: PushDevice): boolean => /Android|iPhone|iPad|iPod/.test(d.user_agent ?? '');

/**
 * התראה אחת לכל מכשיר, גם כשמותקנות בו כמה אפליקציות של הרשת: האפליקציה של האתר שההתראה שלו,
 * ואם היא לא מותקנת, זו שהופעלה אחרונה.
 */
export function pickDevices<T extends PushDevice>(rows: T[], site: string): T[] {
  const time = (r: T) => new Date(r.updatedAt ?? 0).getTime() || 0;
  const best = new Map<string, T>();
  for (const r of rows) {
    const key = r.device_id || r.endpoint;
    const cur = best.get(key);
    const mine = r.site === site;
    if (!cur || (mine && cur.site !== site) || (mine === (cur.site === site) && time(r) > time(cur))) best.set(key, r);
  }
  return [...best.values()];
}

/** true = נמסר לשירות; 'gone' = המכשיר ביטל ויש למחוק אותו. כשל אחר נזרק. */
export async function sendPush(d: PushDevice, payload: PushPayload, keys: { publicKey: string; privateKey: string }): Promise<true | 'gone'> {
  try {
    await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, JSON.stringify(payload), {
      vapidDetails: { subject: 'https://gofreeil.com', ...keys },
      TTL: TTL_SEC,
      urgency: 'high',
      timeout: 10_000,
    });
    return true;
  } catch (e) {
    const status = (e as { statusCode?: number })?.statusCode;
    if (status === 404 || status === 410) return 'gone';
    throw e;
  }
}
