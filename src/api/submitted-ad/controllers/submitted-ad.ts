/**
 * submitted-ad controller
 *
 * GET /submitted-ads?light=1[&site=index] — הפרסומות המאושרות בלי תמונות ה-base64 (~11MB).
 * במקום כל תמונה מוחזר 'data:' (= "יש תמונה"), ו-img_version הוא חותם התוכן שלהן.
 */

import { createHash } from 'crypto';
import { factories } from '@strapi/strapi';

const UID = 'api::submitted-ad.submitted-ad';
const STUB = 'data:';

/** הרשומה הרזה נשמרת בזיכרון ונבנית מחדש רק כש-updatedAt משתנה */
const memo = new Map<string, { updatedAt: string; ad: any }>();

function lighten(ad: any) {
  const hash = createHash('sha1');
  const strip = (v: any): any => {
    if (typeof v === 'string' && v.startsWith('data:')) {
      hash.update(v);
      return STUB;
    }
    if (Array.isArray(v)) return v.map(strip);
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, strip(x)]));
    }
    return v;
  };
  const light = strip(ad);
  return { ...light, img_version: hash.digest('hex').slice(0, 10) };
}

export default factories.createCoreController(UID, ({ strapi }) => ({
  async find(ctx) {
    if (ctx.query.light !== '1') return super.find(ctx);

    const docs = strapi.documents(UID);
    const heads: any[] = await docs.findMany({
      filters: { ad_status: 'approved' },
      fields: ['updatedAt'],
      sort: 'submitted_at:desc',
      limit: 1000,
    });
    const live = new Set(heads.map((h) => h.documentId));
    for (const id of memo.keys()) if (!live.has(id)) memo.delete(id);

    const ads: any[] = [];
    for (const { documentId, updatedAt } of heads) {
      const stamp = String(updatedAt);
      let hit = memo.get(documentId);
      if (hit?.updatedAt !== stamp) {
        const full: any = await docs.findOne({ documentId });
        if (full?.ad_status !== 'approved') continue;
        const clean: any = await this.sanitizeOutput(full, ctx);
        hit = { updatedAt: stamp, ad: lighten(clean) };
        memo.set(documentId, hit);
      }
      ads.push(hit.ad);
    }
    const site = ctx.query.site;
    return { data: site ? ads.filter((a) => a.landing?._site === site) : ads };
  },
}));
