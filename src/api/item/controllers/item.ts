/**
 * item controller
 */

import { factories } from '@strapi/strapi';
import { lighten } from '../../../utils/light-ads';

/**
 * קטגוריות פרטיות: שיחות הצ'אט של "פנויים פנויות" (משתמש/ת ↔ צוות, שני צדדים בשידוך, וצ'אט השדכנים).
 * /api/items פתוח לקריאה בלי התחברות (כל אתרי gofreeil קוראים ממנו), לכן הקטגוריות האלה
 * נחסמות לכל מי שאינו שרת-לשרת עם API Token. האתר כותב וקורא אותן דרך השרת שלו, עם הטוקן.
 */
const PRIVATE_CATEGORIES = ['chat_support', 'chat_match', 'chat_staff'];

/**
 * אחסון פנימי של מדריך בעלי המקצוע (index.gofreeil.com): __idx_shares, __idx_claims,
 * __idx_calnotes, __idx_config, __idx_crm... — טלפונים ופרטים אישיים. רק שרת האתר
 * (API Token) קורא וכותב אותם.
 */
const PRIVATE_PREFIX = '__idx_';

const isPrivate = (category: unknown): boolean => {
  const c = String(category ?? '');
  return PRIVATE_CATEGORIES.includes(c) || c.startsWith(PRIVATE_PREFIX);
};

/** הקטגוריה של פריט קיים לפי documentId (או id) — לבדיקה לפני עדכון ומחיקה. */
const categoryOf = async (id: string): Promise<string> => {
  const where = /^\d+$/.test(id) ? { id: Number(id) } : { documentId: id };
  const rows = await strapi.db.query('api::item.item').findMany({ where, select: ['category'] });
  return rows.map((r: any) => String(r.category ?? '')).find(isPrivate) ?? '';
};

const isServerToken = (ctx: any): boolean => ctx?.state?.auth?.strategy?.name === 'api-token';

/** GET /items?light=1 — extra_fields בלי תמונות ה-base64 (המלא: ~23MB לכל האוסף). לפי id, ונבנה מחדש כש-updatedAt משתנה */
const lightMemo = new Map<number, { updatedAt: string; extra_fields: any; img_version: string }>();
const LIGHT_CHUNK = 100;
const LIGHT_MEMO_MAX = 5000;
let lightQueue: Promise<unknown> = Promise.resolve();

const stampOf = (r: any): string => new Date(r.updatedAt).toISOString();
const isFresh = (r: any): boolean => lightMemo.get(r.id)?.updatedAt === stampOf(r);

async function loadLight(rows: any[]): Promise<void> {
  const missing = rows.filter((r) => !isFresh(r)); // אולי בקשה קודמת בתור כבר טענה
  if (lightMemo.size + missing.length > LIGHT_MEMO_MAX) lightMemo.clear();
  for (let i = 0; i < missing.length; i += LIGHT_CHUNK) {
    const chunk = missing.slice(i, i + LIGHT_CHUNK);
    const full = await strapi.db
      .query('api::item.item')
      .findMany({ where: { id: { $in: chunk.map((r) => r.id) } }, select: ['id', 'updatedAt', 'extra_fields'] });
    for (const r of full as any[]) {
      const { extra_fields, img_version } = lighten({ extra_fields: r.extra_fields });
      lightMemo.set(r.id, { updatedAt: stampOf(r), extra_fields, img_version });
    }
  }
}

/** השורות בלי extra_fields, בתוספת הגרסה הרזה שלו */
async function withLightExtra(rows: any[]): Promise<any[]> {
  if (!rows.every(isFresh)) {
    // בתור: אחרי עלייה של השרת כמה אתרים מבקשים יחד, ואסור לטעון את הכול כמה פעמים במקביל
    const run = lightQueue.then(() => loadLight(rows));
    lightQueue = run.catch(() => {});
    await run;
  }
  return rows.map((r) => {
    const hit = lightMemo.get(r.id);
    return { ...r, extra_fields: hit?.extra_fields ?? null, img_version: hit?.img_version ?? '' };
  });
}

export default factories.createCoreController('api::item.item', () => ({
  async find(ctx) {
    if (!isServerToken(ctx)) {
      const filters = (ctx.query as any)?.filters;
      ctx.query = {
        ...ctx.query,
        filters: { $and: [...(filters ? [filters] : []), { category: { $notIn: PRIVATE_CATEGORIES } }, { category: { $notContains: PRIVATE_PREFIX } }] },
      };
    }
    if ((ctx.query as any)?.light !== '1') return super.find(ctx);

    const attributes = strapi.contentType('api::item.item').attributes as Record<string, any>;
    const fields = Object.keys(attributes).filter((k) => attributes[k].type !== 'relation' && !['extra_fields', 'locale'].includes(k));
    ctx.query = { ...ctx.query, fields };
    const res: any = await super.find(ctx);
    return { ...res, data: await withLightExtra(res.data) };
  },

  async findOne(ctx) {
    const res: any = await super.findOne(ctx);
    if (!isServerToken(ctx) && isPrivate(res?.data?.category)) {
      return ctx.notFound();
    }
    return res;
  },

  async create(ctx) {
    if (!isServerToken(ctx) && isPrivate((ctx.request.body as any)?.data?.category)) {
      return ctx.forbidden();
    }
    return super.create(ctx);
  },

  async update(ctx) {
    if (
      !isServerToken(ctx) &&
      (isPrivate((ctx.request.body as any)?.data?.category) || (await categoryOf(ctx.params.id)))
    ) {
      return ctx.forbidden();
    }
    return super.update(ctx);
  },

  async delete(ctx) {
    if (!isServerToken(ctx) && (await categoryOf(ctx.params.id))) {
      return ctx.forbidden();
    }
    return super.delete(ctx);
  },
}));
