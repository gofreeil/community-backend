/**
 * רשימת הפרסומות המאושרות בלי תמונות ה-base64 (המלאה: ~11MB), מהחדשה לוותיקה, בלי עמודים.
 * במקום כל תמונה מוחזר 'data:' (= "יש תמונה"), ו-img_version הוא חותם התוכן שלהן.
 * משמש את submitted-ads ואת pg-submitted-ads ב-GET ...?light=1
 */

import { createHash } from 'crypto';

const STUB = 'data:';

/** מחליף כל data: URI ברשומה ב-'data:', ומוסיף img_version = חותם התוכן שלהם */
export function lighten(ad: any) {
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

/** הרשומה הרזה נשמרת בזיכרון ונבנית מחדש רק כש-updatedAt משתנה */
export function createLightAds(strapi: any, uid: string) {
  const memo = new Map<string, { updatedAt: string; ad: any }>();

  return async (sanitize: (full: any) => Promise<any>): Promise<any[]> => {
    const docs = strapi.documents(uid);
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
        hit = { updatedAt: stamp, ad: lighten(await sanitize(full)) };
        memo.set(documentId, hit);
      }
      ads.push(hit.ad);
    }
    return ads;
  };
}
