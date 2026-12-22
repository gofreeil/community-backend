/**
 * submitted-ad controller
 *
 * GET /submitted-ads?light=1[&site=index] — המאושרות בלי תמונות (ראה utils/light-ads).
 */

import { factories } from '@strapi/strapi';
import { createLightAds } from '../../../utils/light-ads';

const UID = 'api::submitted-ad.submitted-ad';

export default factories.createCoreController(UID, ({ strapi }) => {
  const lightAds = createLightAds(strapi, UID);
  return {
    async find(ctx) {
      if (ctx.query.light !== '1') return super.find(ctx);
      const ads = await lightAds((full) => this.sanitizeOutput(full, ctx));
      const site = ctx.query.site;
      return { data: site ? ads.filter((a) => a.landing?._site === site) : ads };
    },
  };
});
