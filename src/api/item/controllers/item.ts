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

const isServerToken = (ctx: any): boolean => ctx?.state?.auth?.strategy?.name === 'api-token';

export default factories.createCoreController('api::item.item', () => ({
  async find(ctx) {
    if (!isServerToken(ctx)) {
      const filters = (ctx.query as any)?.filters;
      ctx.query = {
        ...ctx.query,
        filters: { $and: [...(filters ? [filters] : []), { category: { $notIn: PRIVATE_CATEGORIES } }] },
      };
    }
    return super.find(ctx);
  },

  async findOne(ctx) {
    const res: any = await super.findOne(ctx);
    if (!isServerToken(ctx) && PRIVATE_CATEGORIES.includes(String(res?.data?.category ?? ''))) {
      return ctx.notFound();
    }
    return res;
  },
}));
