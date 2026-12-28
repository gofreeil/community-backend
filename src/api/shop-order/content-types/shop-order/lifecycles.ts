// ─────────────────────────────────────────────────────────────
// Lifecycle hooks ל-shop-order — הודעה על כל רכישה בחנות החירות
//
// afterCreate שולח, best-effort וללא תלות בין הערוצים:
//   1. מנהלי החנות (super_admin / shop_admin, לא חסומים): הודעה לתיבת הניהול
//      בקהילה (אוסף messages → ה-lifecycle של message שולח SMS לנייד) + מייל.
//   2. כל מוכר שמוצר שלו נמכר: SMS מיידי לנייד שרשום על המוצר (מה נמכר ולמי
//      לספק) + מייל עם הפירוט המלא ופרטי המשלוח של הלקוח, כדי שיספק (לפי הסכם
//      המוכר האספקה עליו) + הודעה לתיבה בקהילה אם הוא רשום.
//   3. הלקוח: מייל אישור הזמנה.
// מה נשלח נרשם ב-notifications על ההזמנה, לביקורת בפאנל.
// כל כשל נבלע ונרשם בלוג — יצירת ההזמנה לעולם לא נופלת בגלל התראה.
// ─────────────────────────────────────────────────────────────

import type { OrderItem } from '../../controllers/shop-order';
import { sendNotice } from '../../../../utils/phoneNotice';
import { smsEnabled, smsProviderName, toMobileE164 } from '../../../../utils/sms';

const SHOP_URL = 'https://shop.gofreeil.com';
const SHOP_NAME = 'חנות החירות';
const ADMIN_LINK = `${SHOP_URL}/admin.html`;
const SELLER_DASHBOARD_LINK = `${SHOP_URL}/seller-dashboard.html`;
const SUPER_ADMIN_EMAILS = ['yahavanter@gmail.com'];
const SHOP_ADMIN_ROLES = ['super_admin', 'shop_admin'];

const ils = (n: unknown) => `₪${(Math.round(Number(n ?? 0) * 100) / 100).toLocaleString('he-IL')}`;
const esc = (v: unknown) =>
  String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const PAYMENT_HE: Record<string, string> = { card: 'כרטיס אשראי', paypal: 'PayPal', cash: 'מזומן במסירה' };

interface OrderRow {
  id: number;
  documentId: string;
  order_number: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  customer_address?: string;
  customer_city?: string;
  customer_zip?: string;
  note?: string;
  items: OrderItem[];
  subtotal: number;
  shipping: number;
  total: number;
  payment_method?: string;
}

function itemsText(items: OrderItem[]): string {
  return items.map((it) => `• ${it.name} × ${it.qty} — ${ils(it.price * it.qty)}${it.seller_display ? ` (מוכר: ${it.seller_display})` : ''}`).join('\n');
}
function itemsHtml(items: OrderItem[]): string {
  return `<table dir="rtl" style="width:100%;border-collapse:collapse;font-size:14px">
    ${items.map((it) => `<tr>
      <td style="padding:8px 4px;border-bottom:1px solid #e5e7eb">${esc(it.emoji || '📦')} ${esc(it.name)}${it.seller_display ? `<div style="font-size:12px;color:#6b7280">נמכר על ידי ${esc(it.seller_display)}</div>` : ''}</td>
      <td style="padding:8px 4px;border-bottom:1px solid #e5e7eb;white-space:nowrap">× ${it.qty}</td>
      <td style="padding:8px 4px;border-bottom:1px solid #e5e7eb;white-space:nowrap;font-weight:700">${ils(it.price * it.qty)}</td>
    </tr>`).join('')}
  </table>`;
}
function shippingBlock(o: OrderRow): string {
  return [o.customer_name, o.customer_phone, o.customer_email, [o.customer_address, o.customer_city, o.customer_zip].filter(Boolean).join(', ')].filter(Boolean).join(' · ');
}
function wrapHtml(title: string, emoji: string, inner: string): string {
  return `
  <div dir="rtl" style="font-family: Arial, 'Segoe UI', sans-serif; background:#ecfeff; padding:24px; color:#0c4a6e;">
    <div style="max-width:600px; margin:0 auto; background:#ffffff; border:1px solid #a5f3fc; border-radius:16px; overflow:hidden;">
      <div style="background:linear-gradient(135deg,#06b6d4,#0891b2); padding:22px; text-align:center; color:#ffffff;">
        <div style="font-size:36px; line-height:1;">${emoji}</div>
        <h1 style="margin:10px 0 0; font-size:20px; font-weight:800;">${esc(title)}</h1>
      </div>
      <div style="padding:22px; line-height:1.7; font-size:15px;">${inner}</div>
      <div style="background:#f0fdff; border-top:1px solid #a5f3fc; padding:12px 22px; text-align:center; color:#0e7490; font-size:12px;">
        ${SHOP_NAME} · <a href="${SHOP_URL}" style="color:#0891b2; text-decoration:none;">shop.gofreeil.com</a>
      </div>
    </div>
  </div>`;
}
function totalsHtml(o: OrderRow): string {
  return `<p style="margin:12px 0 0;font-size:14px">סכום ביניים: ${ils(o.subtotal)} · משלוח: ${o.shipping ? ils(o.shipping) : 'חינם'} · <strong>סה"כ: ${ils(o.total)}</strong> · תשלום: ${esc(PAYMENT_HE[o.payment_method ?? ''] ?? o.payment_method ?? '')}</p>`;
}

async function sendMail(to: string, subject: string, html: string, text: string): Promise<boolean> {
  if (!to) return false;
  try {
    await strapi.plugin('email').service('email').send({ to, subject, html, text });
    return true;
  } catch (err) {
    strapi.log.error(`[shop-order] mail to ${to} failed: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

async function inboxMessage(receiverId: number, content: string): Promise<boolean> {
  try {
    await strapi.db.query('api::message.message').create({ data: { receiver: receiverId, content, read: false } });
    return true;
  } catch (err) {
    strapi.log.error(`[shop-order] inbox message to ${receiverId} failed: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

async function shopAdmins(): Promise<{ id: number; email: string }[]> {
  const rows = (await strapi.db.query('plugin::users-permissions.user').findMany({
    where: {
      $or: [{ app_role: { $in: SHOP_ADMIN_ROLES } }, { email: { $in: SUPER_ADMIN_EMAILS } }],
      blocked: { $ne: true },
    },
    select: ['id', 'email'],
  })) as { id: number; email: string }[];
  const seen = new Set<number>();
  return rows.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)));
}

// 1. מנהלי החנות
async function notifyAdmins(o: OrderRow, log: Record<string, unknown>) {
  const admins = await shopAdmins();
  const itemCount = o.items.reduce((s, it) => s + it.qty, 0);
  const sellerItems = o.items.filter((it) => it.seller_document_id);
  const content =
    `🛒 הזמנה חדשה ב${SHOP_NAME} ${o.order_number} — ${ils(o.total)}\n` +
    `לקוח: ${o.customer_name} · ${o.customer_phone} · ${o.customer_email}\n` +
    `משלוח: ${[o.customer_address, o.customer_city, o.customer_zip].filter(Boolean).join(', ')}\n` +
    `${itemCount} פריטים:\n${itemsText(o.items)}\n` +
    (sellerItems.length ? `${sellerItems.length} פריטי מוכרים — המוכרים קיבלו SMS ומייל לאספקה\n` : '') +
    `תשלום: ${PAYMENT_HE[o.payment_method ?? ''] ?? o.payment_method}\n` +
    (o.note ? `הערת לקוח: ${o.note}\n` : '') +
    `ניהול ההזמנה ב-${ADMIN_LINK.replace('https://', '')}`;

  const subject = `🛒 הזמנה חדשה ${o.order_number} — ${ils(o.total)} — ${SHOP_NAME}`;
  const html = wrapHtml(`הזמנה חדשה ${o.order_number}`, '🛒', `
    <p style="margin:0 0 10px"><strong>לקוח:</strong> ${esc(shippingBlock(o))}</p>
    ${o.note ? `<p style="margin:0 0 10px"><strong>הערת לקוח:</strong> ${esc(o.note)}</p>` : ''}
    ${itemsHtml(o.items)}
    ${totalsHtml(o)}
    ${sellerItems.length ? `<p style="margin:12px 0 0;font-size:13px;color:#0e7490">${sellerItems.length} פריטים של מוכרים חיצוניים — כל מוכר קיבל SMS ומייל עם פרטי המשלוח. עמלת החנות (10%): ${ils(sellerItems.reduce((s, it) => s + it.price * it.qty, 0) * 0.1)}</p>` : ''}
    <div style="text-align:center;margin:20px 0 4px"><a href="${ADMIN_LINK}" style="display:inline-block;background:#06b6d4;color:#fff;text-decoration:none;font-weight:700;padding:11px 26px;border-radius:12px">לפאנל הניהול</a></div>`);

  const sent: string[] = [];
  for (const a of admins) {
    if (await inboxMessage(a.id, content)) sent.push(`inbox:${a.email}`);
    if (await sendMail(a.email, subject, html, content)) sent.push(`mail:${a.email}`);
  }
  if (!admins.length) strapi.log.warn('[shop-order] אין מנהלי חנות (super_admin/shop_admin) — אין למי להודיע');
  log.admins = sent;
}

// ---- SMS למוכר על כל הזמנה ----
// מייל אפשר לפספס, SMS לא: זה הערוץ שמביא את המוכר לספק בזמן. נשלח לנייד
// שנשמר על המוצר (הנייד האישי של המוכר, ובהיעדרו טלפון החנות).
// SHOP_SELLER_SMS_ENABLED=false מכבה בלי לגעת בקוד; תקרה שעתית מגינה מפני
// באג שמייצר הזמנות בלולאה. כל כשל נבלע — ההזמנה לא נופלת בגלל SMS.
const SELLER_SMS_MAX_BODY = 320;
const HOUR_MS = 60 * 60_000;
let sellerSmsTimes: number[] = [];

function sellerSmsAllowed(): boolean {
  if (process.env.SHOP_SELLER_SMS_ENABLED === 'false' || !smsEnabled()) return false;
  const now = Date.now();
  sellerSmsTimes = sellerSmsTimes.filter((t) => now - t < HOUR_MS);
  const cap = Number(process.env.SHOP_SELLER_SMS_MAX_PER_HOUR ?? 100) || 100;
  if (sellerSmsTimes.length >= cap) {
    strapi.log.warn(`[shop-order] SMS למוכר לא נשלח — תקרת ${cap} לשעה`);
    return false;
  }
  sellerSmsTimes.push(now);
  return true;
}

function sellerSmsBody(o: OrderRow, items: OrderItem[], payout: number): string {
  const head = `🛒 הזמנה חדשה ב${SHOP_NAME}\n${o.order_number} · ${ils(payout)} אליך\n`;
  const foot =
    `לספק: ${[o.customer_name, o.customer_phone, [o.customer_city, o.customer_address].filter(Boolean).join(' ')].filter(Boolean).join(', ')}\n` +
    SELLER_DASHBOARD_LINK;
  const room = SELLER_SMS_MAX_BODY - head.length - foot.length - 1;
  let list = items.map((it) => `${it.qty}× ${it.name}`).join(', ');
  if (list.length > room) list = `${list.slice(0, Math.max(0, room - 1))}…`;
  return `${head}${list}\n${foot}`;
}

async function smsToSeller(o: OrderRow, items: OrderItem[], payout: number, inbox: boolean): Promise<string | null> {
  const to = toMobileE164(items.find((it) => it.seller_phone)?.seller_phone);
  if (!to) return null;
  if (!sellerSmsAllowed()) return null;
  try {
    const via = await sendNotice(to, sellerSmsBody(o, items, payout), { inbox });
    strapi.log.info(`[shop-order] ${o.order_number}: הודעה למוכר ${to}: ${via === 'sms' ? `SMS via ${smsProviderName()}` : via}`);
    return via === 'off' ? null : `${via}:${to}`;
  } catch (err) {
    strapi.log.error(`[shop-order] SMS למוכר ${to} נכשל: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

// 2. המוכרים
async function notifySellers(o: OrderRow, log: Record<string, unknown>) {
  // קיבוץ לפי מוכר: אימייל כשיש, אחרת נייד או מזהה המוצר — כדי שגם מוכר בלי
  // אימייל יקבל את ה-SMS על ההזמנה.
  const bySeller = new Map<string, OrderItem[]>();
  for (const it of o.items) {
    if (!it.seller_document_id) continue;
    const key = (it.seller_email || '').toLowerCase() || it.seller_phone || it.seller_document_id;
    bySeller.set(key, [...(bySeller.get(key) ?? []), it]);
  }
  const sent: string[] = [];
  for (const items of bySeller.values()) {
    const first = items[0];
    const email = (first.seller_email || '').toLowerCase();
    const gross = items.reduce((s, it) => s + it.price * it.qty, 0);
    const fee = gross * 0.1;
    const subject = `💰 מכרת! הזמנה ${o.order_number} ב${SHOP_NAME} — נא לספק`;
    const text =
      `שלום ${first.seller_name || first.seller_display || ''},\n\n` +
      `נמכרו מוצרים שלך ב${SHOP_NAME}. לפי הסכם המוכר, האספקה ללקוח באחריותך.\n\n` +
      `הזמנה: ${o.order_number}\n${itemsText(items)}\n\n` +
      `סה"כ: ${ils(gross)} · עמלת החנות (10%): ${ils(fee)} · יועבר לך: ${ils(gross - fee)} (לאחר 14 יום ממסירה, לפי סעיף 4 להסכם)\n\n` +
      `פרטי משלוח:\n${o.customer_name}\n${o.customer_phone}\n${[o.customer_address, o.customer_city, o.customer_zip].filter(Boolean).join(', ')}\n` +
      (o.note ? `הערת לקוח: ${o.note}\n` : '') +
      `\nפרטי הלקוח נמסרים לצורך אספקת הזמנה זו בלבד (סעיף 9 להסכם).\n\n${SHOP_NAME}`;
    const html = wrapHtml('מכרת! יש הזמנה לספק', '💰', `
      <p style="margin:0 0 10px">שלום ${esc(first.seller_name || first.seller_display || '')},</p>
      <p style="margin:0 0 12px">נמכרו מוצרים שלך ב<strong>${SHOP_NAME}</strong>. לפי הסכם המוכר, האספקה ללקוח באחריותך.</p>
      <p style="margin:0 0 6px"><strong>הזמנה ${esc(o.order_number)}</strong></p>
      ${itemsHtml(items)}
      <p style="margin:12px 0;font-size:14px">סה"כ: ${ils(gross)} · עמלת החנות (10%): ${ils(fee)} · <strong>יועבר לך: ${ils(gross - fee)}</strong><br><span style="color:#6b7280;font-size:12px">לאחר 14 יום ממסירת המוצר ללקוח, לפי סעיף 4 להסכם המוכר</span></p>
      <div style="background:#f0fdff;border:1px solid #a5f3fc;border-radius:12px;padding:14px;margin:12px 0">
        <strong>פרטי משלוח</strong><br>${esc(o.customer_name)}<br>${esc(o.customer_phone)}<br>${esc([o.customer_address, o.customer_city, o.customer_zip].filter(Boolean).join(', '))}
        ${o.note ? `<br><span style="color:#6b7280">הערת לקוח: ${esc(o.note)}</span>` : ''}
      </div>
      <p style="margin:0;font-size:12px;color:#6b7280">פרטי הלקוח נמסרים לצורך אספקת הזמנה זו בלבד (סעיף 9 להסכם המוכר).</p>`);
    // ה-SMS ראשון: הוא מה שמגיע למוכר תוך שניות, לפני שיפתח מייל
    const sms = await smsToSeller(o, items, gross - fee, Number(first.seller_user_id) > 0);
    if (sms) sent.push(sms);
    if (await sendMail(email, subject, html, text)) sent.push(`mail:${email}`);

    const sellerUserId = Number(first.seller_user_id);
    if (Number.isFinite(sellerUserId) && sellerUserId > 0) {
      const inbox =
        `💰 מכרת ב${SHOP_NAME}! הזמנה ${o.order_number}\n${itemsText(items)}\n` +
        `למשלוח: ${o.customer_name}, ${o.customer_phone}, ${[o.customer_address, o.customer_city, o.customer_zip].filter(Boolean).join(', ')}\n` +
        (email ? `פרטים מלאים נשלחו למייל ${email}` : `פרטים מלאים בלוח הבקרה: ${SELLER_DASHBOARD_LINK}`);
      if (await inboxMessage(sellerUserId, inbox)) sent.push(`inbox:${email || sellerUserId}`);
    }
  }
  log.sellers = sent;
}

// 3. הלקוח
async function notifyCustomer(o: OrderRow, log: Record<string, unknown>) {
  const subject = `אישור הזמנה ${o.order_number} — ${SHOP_NAME}`;
  const text =
    `שלום ${o.customer_name},\n\nתודה על ההזמנה ב${SHOP_NAME}! מספר הזמנה: ${o.order_number}\n\n` +
    `${itemsText(o.items)}\n\nסכום ביניים: ${ils(o.subtotal)} · משלוח: ${o.shipping ? ils(o.shipping) : 'חינם'} · סה"כ: ${ils(o.total)}\n` +
    `משלוח אל: ${[o.customer_address, o.customer_city, o.customer_zip].filter(Boolean).join(', ')}\n\n` +
    `מוצרים המסומנים "נמכר על ידי" מסופקים ישירות מהמוכר.\n\n${SHOP_NAME} · ${SHOP_URL}`;
  const html = wrapHtml('ההזמנה התקבלה!', '✅', `
    <p style="margin:0 0 10px">שלום ${esc(o.customer_name)}, תודה על ההזמנה ב<strong>${SHOP_NAME}</strong>.</p>
    <p style="margin:0 0 12px">מספר הזמנה: <strong>${esc(o.order_number)}</strong></p>
    ${itemsHtml(o.items)}
    ${totalsHtml(o)}
    <p style="margin:12px 0 0;font-size:14px"><strong>משלוח אל:</strong> ${esc([o.customer_address, o.customer_city, o.customer_zip].filter(Boolean).join(', '))}</p>
    <p style="margin:12px 0 0;font-size:12px;color:#6b7280">מוצרים המסומנים "נמכר על ידי" מסופקים ישירות מהמוכר.</p>`);
  log.customer = (await sendMail(o.customer_email, subject, html, text)) ? [`mail:${o.customer_email}`] : [];
}

// ביטול הזמנה על ידי הלקוח (controller cancelMine): המנהלים והמוכרים שבהזמנה
// מקבלים הודעה כדי שלא יספקו אותה, והלקוח מקבל אישור ביטול. כל כשל נבלע.
export async function notifyCancelled(o: OrderRow) {
  const items = Array.isArray(o.items) ? o.items : [];
  const who = `${o.customer_name} · ${o.customer_phone}`;
  const log: string[] = [];
  const safe = async (p: Promise<boolean>, tag: string) => { try { if (await p) log.push(tag); } catch { /* נבלע */ } };

  const adminText = `❌ הזמנה ${o.order_number} בוטלה על ידי הלקוח (${who}) — ${ils(o.total)}
${itemsText(items)}
אין לספק אותה.`;
  const adminHtml = wrapHtml(`הזמנה ${o.order_number} בוטלה`, '❌', `
    <p style="margin:0 0 10px">הלקוח <strong>${esc(o.customer_name)}</strong> ביטל את ההזמנה. אין לספק אותה.</p>
    ${itemsHtml(items)}`);
  for (const a of await shopAdmins()) {
    await safe(inboxMessage(a.id, adminText), `inbox:${a.email}`);
    await safe(sendMail(a.email, `❌ הזמנה ${o.order_number} בוטלה — ${SHOP_NAME}`, adminHtml, adminText), `mail:${a.email}`);
  }

  const bySeller = new Map<string, OrderItem[]>();
  for (const it of items) {
    if (!it.seller_document_id) continue;
    const key = (it.seller_email || '').toLowerCase() || it.seller_phone || it.seller_document_id;
    bySeller.set(key, [...(bySeller.get(key) ?? []), it]);
  }
  for (const list of bySeller.values()) {
    const first = list[0];
    const text = `❌ הזמנה ${o.order_number} ב${SHOP_NAME} בוטלה על ידי הלקוח — אין לשלוח אותה.
${itemsText(list)}
המלאי הוחזר אוטומטית.`;
    const to = toMobileE164(list.find((it) => it.seller_phone)?.seller_phone);
    if (to && sellerSmsAllowed()) {
      try { const via = await sendNotice(to, `❌ הזמנה ${o.order_number} בוטלה על ידי הלקוח - אין לשלוח אותה.
${SELLER_DASHBOARD_LINK}`, { inbox: Number(first.seller_user_id) > 0 }); log.push(`${via}:${to}`); } catch { /* נבלע */ }
    }
    await safe(sendMail((first.seller_email || '').toLowerCase(), `❌ הזמנה ${o.order_number} בוטלה — אין לשלוח`, wrapHtml('ההזמנה בוטלה - אין לשלוח', '❌', `
      <p style="margin:0 0 10px">הלקוח ביטל את הזמנה <strong>${esc(o.order_number)}</strong>. אם עוד לא שלחת - אין צורך לשלוח. המלאי הוחזר אוטומטית.</p>
      ${itemsHtml(list)}`), text), `mail:${first.seller_email}`);
    const sellerUserId = Number(first.seller_user_id);
    if (Number.isFinite(sellerUserId) && sellerUserId > 0) await safe(inboxMessage(sellerUserId, text), `inbox:${sellerUserId}`);
  }

  await safe(sendMail(o.customer_email, `ההזמנה ${o.order_number} בוטלה — ${SHOP_NAME}`, wrapHtml('ההזמנה בוטלה', '✅', `
    <p style="margin:0 0 10px">שלום ${esc(o.customer_name)}, הזמנה <strong>${esc(o.order_number)}</strong> בוטלה לבקשתך. לא תחויב/י עליה.</p>
    ${itemsHtml(items)}`), `שלום ${o.customer_name}, הזמנה ${o.order_number} בוטלה לבקשתך. לא תחויב/י עליה.

${SHOP_NAME}`), `mail:${o.customer_email}`);

  strapi.log.info(`[shop-order] ${o.order_number} cancelled by customer, notified: ${log.join(', ')}`);
}

export default {
  async afterCreate(event: any) {
    const o = event?.result as OrderRow | undefined;
    if (!o?.id) return;
    const log: Record<string, unknown> = { at: new Date().toISOString() };
    try {
      await Promise.all([
        notifyAdmins(o, log).catch((e) => strapi.log.error(`[shop-order] notifyAdmins: ${e?.message ?? e}`)),
        notifySellers(o, log).catch((e) => strapi.log.error(`[shop-order] notifySellers: ${e?.message ?? e}`)),
        notifyCustomer(o, log).catch((e) => strapi.log.error(`[shop-order] notifyCustomer: ${e?.message ?? e}`)),
      ]);
      await strapi.db.query('api::shop-order.shop-order').update({ where: { id: o.id }, data: { notifications: log } });
      strapi.log.info(`[shop-order] ${o.order_number} notified: ${JSON.stringify(log)}`);
    } catch (err) {
      strapi.log.warn(`[shop-order] notification hook failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  },
};
