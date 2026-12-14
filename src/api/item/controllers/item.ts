/**
 * item controller
 */

import { factories } from '@strapi/strapi';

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

export default factories.createCoreController('api::item.item', () => ({
  async find(ctx) {
    if (!isServerToken(ctx)) {
      const filters = (ctx.query as any)?.filters;
      ctx.query = {
        ...ctx.query,
        filters: { $and: [...(filters ? [filters] : []), { category: { $notIn: PRIVATE_CATEGORIES } }, { category: { $notContains: PRIVATE_PREFIX } }] },
      };
    }
    return super.find(ctx);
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
