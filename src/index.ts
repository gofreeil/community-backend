import type { Core } from '@strapi/strapi';
import fs from 'fs';
import path from 'path';
import { seedPGCampaigns } from './seeds/pg-campaigns';
import { seedCriticismCities } from './seeds/criticism-cities';
import { registerDbLimitGuard } from './utils/dbLimitGuard';

async function runMigrations(strapi: Core.Strapi) {
  const db = strapi.db;
  const client = process.env.DATABASE_CLIENT;

  if (client !== 'postgres') {
    strapi.log.info('[migrations] Skipping - not PostgreSQL');
    return;
  }

  // __dirname ב-build = dist/ → migrations נמצא ב-root של הפרויקט
  const migrationsDir = path.join(__dirname, '..', 'migrations');
  // fallback אם הbuild שונה
  const migrationsDir2 = path.join(process.cwd(), 'migrations');
  const finalMigrationsDir = fs.existsSync(migrationsDir) ? migrationsDir : migrationsDir2;

  if (!fs.existsSync(finalMigrationsDir)) {
    strapi.log.warn(`[migrations] No migrations folder found (checked: ${migrationsDir}, ${migrationsDir2})`);
    return;
  }

  // Create tracking table if it doesn't exist
  await db.connection.raw(`
    CREATE TABLE IF NOT EXISTS _custom_migrations (
      id SERIAL PRIMARY KEY,
      filename VARCHAR(255) UNIQUE NOT NULL,
      ran_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  const files = fs
    .readdirSync(finalMigrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const filename of files) {
    const already = await db.connection('_custom_migrations')
      .where({ filename })
      .first();

    if (already) {
      strapi.log.info(`[migrations] Already ran: ${filename}`);
      continue;
    }

    const sql = fs.readFileSync(path.join(finalMigrationsDir, filename), 'utf8');

    try {
      await db.connection.raw(sql);
      await db.connection('_custom_migrations').insert({ filename });
      strapi.log.info(`[migrations] ✅ Ran: ${filename}`);
    } catch (err) {
      strapi.log.error(`[migrations] ❌ Failed: ${filename}`);
      strapi.log.error(err);
      throw err;
    }
  }
}

// רשימת הרשאות נדרשות לכל role - אם חסר, נוצר; קיים מדלגים.
// לא מוחקים הרשאות קיימות (גם אם לא ברשימה) כדי לא לשבור התאמות ידניות.
const PERMISSIONS: Record<'public' | 'authenticated', string[]> = {
    public: [
        // תוכן ציבורי - קריאה בלבד
        'api::event.event.find',
        'api::event.event.findOne',
        'api::post.post.find',
        'api::post.post.findOne',
        'api::news-ticker-item.news-ticker-item.find',
        'api::news-ticker-item.news-ticker-item.findOne',
        'api::submitted-ad.submitted-ad.find',
        'api::submitted-ad.submitted-ad.findOne',
        'api::advertisement.advertisement.find',
        'api::advertisement.advertisement.findOne',
        'api::city.city.find',
        'api::city.city.findOne',
        'api::community-fund.community-fund.find',
        'api::community-fund.community-fund.findOne',
        'api::revenue-config.revenue-config.find',
        'api::item.item.find',
        'api::item.item.findOne',
        // אתר הדירוג הציבורי — מוצר נפרד לגמרי, collection מבודד משלו.
        // (שאר האתרים — גמ"ח ארצי/אבידות/בעלי מקצוע/שידוכין — חולקים את item
        //  עם "קהילה בשכונה" בכוונה, לצורך סנכרון דו-כיווני של פריטים.)
        'api::pr-item.pr-item.find',
        'api::pr-item.pr-item.findOne',
        // חתימת אמנה אנונימית - יצירה בלבד (אין find ציבורי)
        'api::charter-signature.charter-signature.create',
        // Purchasing-Groups - תוכן ציבורי לקריאה
        'api::pg-campaign.pg-campaign.find',
        'api::pg-campaign.pg-campaign.findOne',
        // תגובות סקר - יצירה אנונימית + קריאה ציבורית (משוב גלוי בעמוד)
        'api::pg-satisfaction-response.pg-satisfaction-response.create',
        'api::pg-satisfaction-response.pg-satisfaction-response.find',
        'api::pg-satisfaction-response.pg-satisfaction-response.findOne',
        // מוני התנועה של אתר קבוצות הרכישה - רישום אירוע בלבד (נקרא משרת
        // האתר, בלי טוקן). הקריאה (summary) אינה ציבורית.
        'api::pg-site-event.pg-site-event.track',
        // לידים (טופס ההצטרפות שמחליף את טפסי גוגל) - קבלה בלבד, נקרא משרת האתר.
        // אין קריאה ציבורית ואין מחיקה לאף תפקיד.
        'api::pg-lead.pg-lead.submit',
        // Chachmei-Haeda (ch-) - תוכן ציבורי לקריאה
        'api::ch-charter-signature.ch-charter-signature.find',
        'api::ch-charter-signature.ch-charter-signature.findOne',
        'api::ch-charter-signature.ch-charter-signature.create',
        'api::ch-article.ch-article.find',
        'api::ch-article.ch-article.findOne',
        'api::ch-qa-item.ch-qa-item.find',
        'api::ch-qa-item.ch-qa-item.findOne',
        'api::ch-question-submission.ch-question-submission.create',
        'api::ch-activity-item.ch-activity-item.find',
        'api::ch-activity-item.ch-activity-item.findOne',
        'api::ch-hearing.ch-hearing.find',
        'api::ch-hearing.ch-hearing.findOne',
        'api::ch-ruling.ch-ruling.find',
        'api::ch-ruling.ch-ruling.findOne',
        'api::ch-hearing-request.ch-hearing-request.create',
        'api::ch-rabbi.ch-rabbi.find',
        'api::ch-rabbi.ch-rabbi.findOne',
        'api::ch-news-item.ch-news-item.find',
        'api::ch-news-item.ch-news-item.findOne',
        'api::ch-home-config.ch-home-config.find',
        // דריסות-טקסט לדפי תוכן קבועים — האתר טוען אותן בכל רינדור, קריאה ציבורית
        'api::ch-text-override.ch-text-override.find',
        'api::ch-text-override.ch-text-override.findOne',
        // אינדקס בעלי המקצוע (index.gofreeil.com) — collection מבודד (idx-), קריאה ציבורית
        // + מוני צפייה/חשיפת-טלפון אטומיים (custom). יצירה אינה ציבורית — עוברת דרך
        // שרת האתר עם STRAPI_TOKEN (anti-spam) או דרך JWT של משתמש מחובר.
        'api::idx-business.idx-business.find',
        'api::idx-business.idx-business.findOne',
        'api::idx-business.idx-business.view',
        'api::idx-business.idx-business.revealPhone',
        'api::idx-review.idx-review.find',
        'api::idx-review.idx-review.findOne',
        // אדמיני אתרי הרשת — תצוגה ציבורית קריאה-בלבד בכרטיסיית "ניהול הרשת"
        // שב-gofreeil.com/about (ללא communityId ונתוני ביקורת; הכתיבה נשארת בסופר-אדמין).
        'plugin::users-permissions.user.siteAdminsPublicGet',
        // חנות החירות (shop-) — מוצרים שהקהל מגיש למכירה. ציבורי רואה רק approved
        // ורק שדות מוצר (ה-controller מסנן); הגשה אנונימית מותרת (נכפה pending +
        // תיעוד קבלת הסכם המוכר). אישור/דחייה — מנהל חנות בלבד.
        'api::shop-seller-product.shop-seller-product.find',
        'api::shop-seller-product.shop-seller-product.findOne',
        // מוצר "לא מוצג בחנות" נפתח רק למי שקיבל את הקישור
        'api::shop-seller-product.shop-seller-product.byLink',
        'api::shop-seller-product.shop-seller-product.create',
        // הזמנה מהצ'קאאוט — יצירה ציבורית (ה-controller מאמת ומחשב מחדש; afterCreate
        // מודיע למנהלים, למוכרים וללקוח). קריאה/עדכון — מנהל חנות בלבד.
        'api::shop-order.shop-order.create',
        // "רכשו גם" - ספירות אנונימיות של מוצרים שנרכשו יחד (מזהים בלבד)
        'api::shop-order.shop-order.related',
        // דריסות תוכן של חנות החירות (טקסטים/תמונות שסופר-אדמין ערך מתוך האתר) —
        // האתר טוען אותן בכל טעינת דף, קריאה ציבורית
        // עיצוב דף החנות שהמוכר בנה בסטודיו - קריאה ציבורית של שדה אחד
        // (store_design) ורק לחנות מאושרת, כדי שכל מי שנכנס לדף החנות יראה את
        // מה שהמוכר עיצב. שאר רשומת החנות אינה ציבורית.
        'api::shop-store.shop-store.design',
        // רשימת החנויות המאושרות (פרטים ציבוריים בלבד) והלוגו שלהן - כדי שחנות
        // מאושרת תופיע בקניון גם לפני שיש לה מוצרים
        'api::shop-store.shop-store.publicList',
        'api::shop-store.shop-store.logo',
        'api::shop-site-override.shop-site-override.find',
        'api::shop-site-override.shop-site-override.findOne',
        // דירוגים ותגובות על מוצרים בחנות — קריאה ציבורית (שדות תצוגה בלבד, ה-controller מסנן)
        'api::shop-product-comment.shop-product-comment.find',
        'api::shop-product-comment.shop-product-comment.summary',
        // מבקר רשויות המדינה (criticism) — קריאה ציבורית בלבד. ה-controllers מסננים: פניות
        // מאושרות בלבד, בלי כתובות מייל, ופנייה אנונימית בלי שם. כתיבה/מודרציה — בלי הרשאת role.
        'api::inquiry.inquiry.find',
        'api::inquiry.inquiry.findOne',
        'api::concil-member.concil-member.find',
        'api::concil-member.concil-member.findOne',
        'api::specialty.specialty.find',
        'api::specialty.specialty.findOne',
        'api::partner.partner.find',
        'api::partner.partner.findOne',
        'api::cr-post.cr-post.find',
        'api::cr-post.cr-post.findOne',
    ],
    authenticated: [
        // מבקר רשויות המדינה (criticism) — הגשת פנייה/חדשה, תמיכה וסגירה של פנייה שלך. ה-controller
        // כופה pending, בעלים מה-JWT ובודק בעלות; אישור/דחייה/מענה רק מ-API Token של שרת האתר.
        // (העלאת תמונה לא מקבלת הרשאת upload: היא עוברת דרך שרת האתר עם טוקן-שרת.)
        'api::inquiry.inquiry.find',
        'api::inquiry.inquiry.findOne',
        'api::inquiry.inquiry.create',
        'api::inquiry.inquiry.support',
        'api::inquiry.inquiry.close',
        'api::concil-member.concil-member.find',
        'api::concil-member.concil-member.findOne',
        'api::specialty.specialty.find',
        'api::specialty.specialty.findOne',
        'api::partner.partner.find',
        'api::partner.partner.findOne',
        'api::cr-post.cr-post.find',
        'api::cr-post.cr-post.findOne',
        'api::cr-post.cr-post.create',
        // יורש מ-public + יכולות יצירה/עדכון של תוכן משלו
        'api::event.event.create',
        'api::event.event.update',
        'api::event.event.delete',
        'api::item.item.create',
        'api::item.item.update',
        'api::item.item.delete',
        // אתר הדירוג הציבורי — CRUD ב-collection המבודד שלו
        'api::pr-item.pr-item.create',
        'api::pr-item.pr-item.update',
        'api::pr-item.pr-item.delete',
        // אינדקס בעלי המקצוע — כתיבת חוות דעת בשם המשתמש המחובר. ההרשאה הזו היא
        // מה שמאפשר ל-controller להצמיד זהות (user/user_id) מ-ctx.state.user; בלעדיה
        // הבקשה עם ה-JWT נדחית ב-403, האתר נופל ל-STRAPI_TOKEN, ולביקורת אין בעלים —
        // ואז גם בדיקת "חוות דעת אחת לעסק" באתר לא מוצאת לפי מה לזהות.
        // אין כאן עקיפת מודרציה: ה-controller כופה status=pending בכל מסלול,
        // ו-update (אישור/דחייה) נשאר חסום לאדמין/טוקן-שרת בלבד.
        'api::idx-review.idx-review.create',
        'api::submitted-ad.submitted-ad.create',
        'api::submitted-ad.submitted-ad.update',
        'api::coordinator-request.coordinator-request.create',
        // שכונות שהוצעו ע"י תושבים (עם פין על המפה) - יצירה + קריאה
        'api::neighborhood.neighborhood.create',
        'api::neighborhood.neighborhood.find',
        'api::neighborhood.neighborhood.findOne',
        'api::charter-signature.charter-signature.find',
        'api::charter-signature.charter-signature.findOne',
        'api::lost-found-request.lost-found-request.find',
        'api::lost-found-request.lost-found-request.findOne',
        'api::lost-found-request.lost-found-request.create',
        'api::lost-found-request.lost-found-request.update',
        'api::push-subscription.push-subscription.create',
        'api::push-subscription.push-subscription.delete',
        'api::push-subscription.push-subscription.find',
        'api::advertisement-order.advertisement-order.create',
        // קריאת תוכן ציבורי גם כשמחוברים
        'api::event.event.find',
        'api::event.event.findOne',
        'api::post.post.find',
        'api::post.post.findOne',
        'api::news-ticker-item.news-ticker-item.find',
        'api::news-ticker-item.news-ticker-item.findOne',
        'api::submitted-ad.submitted-ad.find',
        'api::submitted-ad.submitted-ad.findOne',
        'api::advertisement.advertisement.find',
        'api::advertisement.advertisement.findOne',
        'api::city.city.find',
        'api::city.city.findOne',
        'api::community-fund.community-fund.find',
        'api::community-fund.community-fund.findOne',
        'api::revenue-config.revenue-config.find',
        'api::item.item.find',
        'api::item.item.findOne',
        // אתר הדירוג הציבורי — קריאה ב-collection המבודד גם כשמחוברים
        'api::pr-item.pr-item.find',
        'api::pr-item.pr-item.findOne',
        // Purchasing-Groups
        'api::pg-campaign.pg-campaign.find',
        'api::pg-campaign.pg-campaign.findOne',
        // עריכת תוכן עסקה מפאנל הניהול של האתר. ה-controller דוחה כל מי
        // שאינו צוות; ההרשאה כאן רק פותחת את ה-endpoint לטיפול בו.
        'api::pg-campaign.pg-campaign.create',
        'api::pg-campaign.pg-campaign.update',
        'api::pg-satisfaction-response.pg-satisfaction-response.create',
        'api::pg-satisfaction-response.pg-satisfaction-response.find',
        'api::pg-satisfaction-response.pg-satisfaction-response.findOne',
        // מוני התנועה: גם משתמש מחובר רושם אירועים; הסיכום למסך הניהול
        // נפתח כאן לכל מחובר, וה-controller דוחה כל מי שאינו צוות (app_role).
        'api::pg-site-event.pg-site-event.track',
        'api::pg-site-event.pg-site-event.summary',
        // ה-controller שלנו דוחה כל מי שאינו super_admin; ההרשאה כאן רק פותחת את ה-endpoint לטיפול ב-controller
        'api::pg-satisfaction-response.pg-satisfaction-response.update',
        'api::pg-satisfaction-response.pg-satisfaction-response.delete',
        // לייק/תגובה ציבוריים — כל משתמש מחובר; הזיהוי לפי ctx.state.user ב-controller
        'api::pg-satisfaction-response.pg-satisfaction-response.toggleLike',
        'api::pg-satisfaction-response.pg-satisfaction-response.addReply',
        // פניות תמיכה (צ'אט עם ההנהלה וחברות השירות); בעלות/תפקיד נאכפים ב-controller
        'api::pg-support-ticket.pg-support-ticket.inbox',
        'api::pg-support-ticket.pg-support-ticket.open',
        'api::pg-support-ticket.pg-support-ticket.thread',
        'api::pg-support-ticket.pg-support-ticket.message',
        'api::pg-support-ticket.pg-support-ticket.manage',
        // לידים: קבלה, ומסך הניהול. ה-controller מחזיר לכל משתמש רק את מה שמותר לו
        // (אדמין - הכול; חברת שירות - העסקאות ששויכו למייל שלה; אחרים - 403).
        'api::pg-lead.pg-lead.submit',
        'api::pg-lead.pg-lead.inbox',
        'api::pg-lead.pg-lead.counts',
        'api::pg-lead.pg-lead.manage',
        'api::pg-lead.pg-lead.providers',
        'api::pg-lead.pg-lead.setProvider',
        // ניהול הפרסומות באתר: אישור/השהיה/אשפה (update) ומחיקה לצמיתות (delete).
        // ה-controller דוחה update ממי שאינו אדמין ו-delete ממי שאינו super_admin;
        // delete לא הוענק עד כה בכלל - והמחיקה מהאתר נחסמה ב-403.
        'api::pg-submitted-ad.pg-submitted-ad.update',
        'api::pg-submitted-ad.pg-submitted-ad.delete',
        // חתימות אמנת חכמי העדה — "החתימה שלי" + עריכה עצמית; אכיפת בעלות/תפקיד ב-controller
        'api::ch-charter-signature.ch-charter-signature.mine',
        'api::ch-charter-signature.ch-charter-signature.selfUpdate',
        // אינדקס בעלי המקצוע — CRUD ב-collection המבודד; בעלות/מודרציה נאכפים ב-controller
        'api::idx-business.idx-business.find',
        'api::idx-business.idx-business.findOne',
        'api::idx-business.idx-business.create',
        'api::idx-business.idx-business.update',
        'api::idx-business.idx-business.delete',
        'api::idx-business.idx-business.mine',
        'api::idx-business.idx-business.view',
        'api::idx-business.idx-business.revealPhone',
        'api::idx-review.idx-review.find',
        'api::idx-review.idx-review.findOne',
        'api::idx-review.idx-review.create',
        'api::idx-review.idx-review.update',
        'api::idx-review.idx-review.delete',
        // ניהול אדמיני תוכן ע"י סופר-אדמין; אכיפת תפקיד ב-controller
        'plugin::users-permissions.user.chAdminList',
        'plugin::users-permissions.user.chAdminSetRole',
        'plugin::users-permissions.user.chAdminSetPhone',
        // רשימת כל הרשומים לפאנל הניהול; אכיפת סופר-אדמין ב-controller
        'plugin::users-permissions.user.chUserList',
        // סימון אתר-ההרשמה של המשתמש הנוכחי (כל משתמש מחובר, לחשבונו בלבד)
        'plugin::users-permissions.user.chClaimOrigin',
        // אדמיני אתרי הרשת לפאנל של gofreeil.com; אכיפת סופר-אדמין ב-controller
        'plugin::users-permissions.user.siteAdminsGet',
        'plugin::users-permissions.user.siteAdminsSet',
        'plugin::users-permissions.user.networkUsersGet',
        'plugin::users-permissions.user.networkUserSetRole',
        // לוח המשימות והדיווחים של צוות הרשת; אכיפת צוות (סופר-אדמין/אדמין אתר) ב-controller
        'plugin::users-permissions.user.networkBoardGet',
        'plugin::users-permissions.user.networkBoardSet',
        // Freedom TV: כל משתמש מחובר מוסיף שורה משלו ורואה רק אותה; ה-controller מסנן
        'plugin::users-permissions.user.networkBoardGuestGet',
        'plugin::users-permissions.user.networkBoardGuestAdd',
        // חנות החירות — הגשת מוצר בשם משתמש מחובר (מצמיד seller_user_id), "המוצרים
        // שלי", ואישור/דחייה/מחיקה שה-controller פותח רק ל-super_admin / shop_admin.
        'api::shop-seller-product.shop-seller-product.find',
        'api::shop-seller-product.shop-seller-product.findOne',
        'api::shop-seller-product.shop-seller-product.create',
        'api::shop-seller-product.shop-seller-product.update',
        'api::shop-seller-product.shop-seller-product.delete',
        'api::shop-seller-product.shop-seller-product.mine',
        // ניהול מלאי עצמי - המוכר מעדכן כמות/מחיר/אספקה על המוצר שלו בלבד; אכיפת בעלות ב-controller
        'api::shop-seller-product.shop-seller-product.updateMine',
        // מחיקת מוצר על ידי המוכר - רק מוצר שלו; אכיפת בעלות ב-controller
        'api::shop-seller-product.shop-seller-product.deleteMine',
        // החנות של המוכר (שלב "פתיחת חנות" לפני העלאת מוצרים) - קריאה ושמירה של הרשומה
        // של המשתמש עצמו בלבד (mine/upsert); find/findOne/update/delete נפתחים ב-controller רק למנהל חנות
        'api::shop-store.shop-store.mine',
        'api::shop-store.shop-store.upsert',
        'api::shop-store.shop-store.design',
        'api::shop-store.shop-store.publicList',
        'api::shop-store.shop-store.logo',
        'api::shop-store.shop-store.find',
        'api::shop-store.shop-store.findOne',
        // אישור/דחיית חנות - ההכרעה היחידה בקניון; ה-controller פותח אותה רק למנהל חנות
        'api::shop-store.shop-store.update',
        'api::shop-store.shop-store.delete',
        // הזמנות החנות — ה-controller פותח find/update/delete רק ל-super_admin / shop_admin
        'api::shop-order.shop-order.create',
        'api::shop-order.shop-order.find',
        'api::shop-order.shop-order.findOne',
        'api::shop-order.shop-order.update',
        'api::shop-order.shop-order.delete',
        'api::shop-order.shop-order.related',
        // היסטוריית ההזמנות של המשתמש המחובר (דף החשבון בחנות)
        'api::shop-order.shop-order.mine',
        // ההזמנות שכוללות מוצר של המוכר המחובר (לוח המכוונים שלו) - אכיפת סינון ב-controller
        'api::shop-order.shop-order.mineSeller',
        // המוכר מעדכן סטטוס אספקה של הפריטים שלו בהזמנה; אכיפת בעלות ב-controller
        'api::shop-order.shop-order.updateMineSeller',
        // הלקוח מבטל הזמנה שלו (רק כל עוד היא חדשה); אכיפה ב-controller
        'api::shop-order.shop-order.cancelMine',
        // דריסות תוכן של החנות — ה-controller פותח כתיבה (upsert/update/delete) רק לסופר-אדמין
        'api::shop-site-override.shop-site-override.find',
        'api::shop-site-override.shop-site-override.findOne',
        'api::shop-site-override.shop-site-override.upsert',
        'api::shop-site-override.shop-site-override.create',
        'api::shop-site-override.shop-site-override.update',
        'api::shop-site-override.shop-site-override.delete',
        // דירוגים ותגובות על מוצרים — דירוג, לייק ותגובה-לתגובה למחוברים; מחיקה לכותב או
        // למנהל חנות; update (נעיצה / תשובת מנהל) למנהל חנות בלבד (נאכף ב-controller)
        'api::shop-product-comment.shop-product-comment.find',
        'api::shop-product-comment.shop-product-comment.summary',
        'api::shop-product-comment.shop-product-comment.create',
        'api::shop-product-comment.shop-product-comment.update',
        'api::shop-product-comment.shop-product-comment.delete',
        'api::shop-product-comment.shop-product-comment.toggleLike',
        'api::shop-product-comment.shop-product-comment.addReply',
        // חיבור אתרים חיצוניים (חירות TV): קוד כניסה חד-פעמי למשתמש המחובר, ושמירת תמונה/שם בסוף
        // הרשמה (רק לשדות ריקים בחשבון שלו) - ראה api/external-sso
        'api::external-sso.external-sso.code',
        'api::external-sso.external-sso.myProfile',
        // הכינוי של המשתמש עצמו (השם שמוצג בכל אתרי הרשת), נערך בפרופיל של יוצאים לחירות
        'api::external-sso.external-sso.myNickname',
    ],
};

// הרשאות חשודות שצריכות להישאר כבויות (סיכון אבטחה)
const PERMISSIONS_TO_REVOKE: Record<'public', string[]> = {
    public: [
        // חשיפת רשימת משתמשים - אסור
        'plugin::users-permissions.user.find',
        'plugin::users-permissions.user.findOne',
        'plugin::users-permissions.user.update',
        'plugin::users-permissions.user.destroy',
    ],
};

// כל הפעולות שעורך חכמי העדה יכול לעשות על תכני ch-*
const CHACHMEI_EDITOR_PERMISSIONS: string[] = [
    'api::ch-charter-signature.ch-charter-signature.find',
    'api::ch-charter-signature.ch-charter-signature.findOne',
    'api::ch-charter-signature.ch-charter-signature.create',
    'api::ch-charter-signature.ch-charter-signature.update',
    'api::ch-charter-signature.ch-charter-signature.delete',
    'api::ch-article.ch-article.find',
    'api::ch-article.ch-article.findOne',
    'api::ch-article.ch-article.create',
    'api::ch-article.ch-article.update',
    'api::ch-article.ch-article.delete',
    'api::ch-qa-item.ch-qa-item.find',
    'api::ch-qa-item.ch-qa-item.findOne',
    'api::ch-qa-item.ch-qa-item.create',
    'api::ch-qa-item.ch-qa-item.update',
    'api::ch-qa-item.ch-qa-item.delete',
    'api::ch-question-submission.ch-question-submission.find',
    'api::ch-question-submission.ch-question-submission.findOne',
    'api::ch-question-submission.ch-question-submission.update',
    'api::ch-question-submission.ch-question-submission.delete',
    'api::ch-activity-item.ch-activity-item.find',
    'api::ch-activity-item.ch-activity-item.findOne',
    'api::ch-activity-item.ch-activity-item.create',
    'api::ch-activity-item.ch-activity-item.update',
    'api::ch-activity-item.ch-activity-item.delete',
    'api::ch-hearing.ch-hearing.find',
    'api::ch-hearing.ch-hearing.findOne',
    'api::ch-hearing.ch-hearing.create',
    'api::ch-hearing.ch-hearing.update',
    'api::ch-hearing.ch-hearing.delete',
    'api::ch-ruling.ch-ruling.find',
    'api::ch-ruling.ch-ruling.findOne',
    'api::ch-ruling.ch-ruling.create',
    'api::ch-ruling.ch-ruling.update',
    'api::ch-ruling.ch-ruling.delete',
    'api::ch-hearing-request.ch-hearing-request.find',
    'api::ch-hearing-request.ch-hearing-request.findOne',
    'api::ch-hearing-request.ch-hearing-request.update',
    'api::ch-hearing-request.ch-hearing-request.delete',
    'api::ch-rabbi.ch-rabbi.find',
    'api::ch-rabbi.ch-rabbi.findOne',
    'api::ch-rabbi.ch-rabbi.create',
    'api::ch-rabbi.ch-rabbi.update',
    'api::ch-rabbi.ch-rabbi.delete',
    'api::ch-news-item.ch-news-item.find',
    'api::ch-news-item.ch-news-item.findOne',
    'api::ch-news-item.ch-news-item.create',
    'api::ch-news-item.ch-news-item.update',
    'api::ch-news-item.ch-news-item.delete',
    'api::ch-home-config.ch-home-config.find',
    'api::ch-home-config.ch-home-config.update',
    'api::ch-text-override.ch-text-override.find',
    'api::ch-text-override.ch-text-override.findOne',
    'api::ch-text-override.ch-text-override.create',
    'api::ch-text-override.ch-text-override.update',
    'api::ch-text-override.ch-text-override.delete',
    // קריאת פרטי המשתמש המחובר (לבדיקת תפקיד)
    'plugin::users-permissions.user.me',
];

async function ensureChachmeiEditorRole(strapi: Core.Strapi): Promise<{ id: number } | null> {
    try {
        const existing = await strapi.db.query('plugin::users-permissions.role').findOne({
            where: { type: 'chachmei_editor' },
        });
        if (existing) return existing as { id: number };
        const created = await strapi.db.query('plugin::users-permissions.role').create({
            data: {
                name: 'Chachmei Editor',
                description: 'עורך תוכן באתר חכמי העדה - יכול לנהל את כל תכני ch-*',
                type: 'chachmei_editor',
            },
        });
        strapi.log.info(`[bootstrap] ✅ role "chachmei_editor" נוצר (id=${(created as any).id})`);
        return created as { id: number };
    } catch (e) {
        strapi.log.warn('[bootstrap] ensureChachmeiEditorRole נכשל:', e instanceof Error ? e.message : String(e));
        return null;
    }
}

async function ensurePermissions(strapi: Core.Strapi) {
    try {
        const roles = await strapi.db.query('plugin::users-permissions.role').findMany({
            where: { type: { $in: ['public', 'authenticated'] } },
        });
        const publicRole = roles.find((r: { type: string }) => r.type === 'public');
        const authRole   = roles.find((r: { type: string }) => r.type === 'authenticated');
        if (!publicRole || !authRole) {
            strapi.log.warn('[bootstrap] public/authenticated roles לא נמצאו - מדלג על ensurePermissions');
            return;
        }
        const chachmeiRole = await ensureChachmeiEditorRole(strapi);

        const grant = async (roleId: number, action: string) => {
            const existing = await strapi.db.query('plugin::users-permissions.permission').findOne({
                where: { action, role: roleId },
            });
            if (existing) return false;
            try {
                await strapi.db.query('plugin::users-permissions.permission').create({
                    data: { action, role: roleId },
                });
                return true;
            } catch (e) {
                strapi.log.warn(`[bootstrap] grant ${action} נכשל:`, e instanceof Error ? e.message : String(e));
                return false;
            }
        };

        const revoke = async (roleId: number, action: string) => {
            const existing = await strapi.db.query('plugin::users-permissions.permission').findOne({
                where: { action, role: roleId },
            });
            if (!existing) return false;
            await strapi.db.query('plugin::users-permissions.permission').delete({
                where: { id: existing.id },
            });
            return true;
        };

        let added = 0;
        for (const action of PERMISSIONS.public)        if (await grant(publicRole.id, action)) added++;
        for (const action of PERMISSIONS.authenticated) if (await grant(authRole.id,   action)) added++;
        if (chachmeiRole) {
            for (const action of CHACHMEI_EDITOR_PERMISSIONS) if (await grant(chachmeiRole.id, action)) added++;
            // עורך תוכן משתמש באותו חשבון בכל אתרי gofreeil (SSO משותף) — ה-role חייב
            // להיות סופרסט של authenticated, אחרת מינוי לאדמין ישבור לו את שאר האתרים
            for (const action of PERMISSIONS.public)        if (await grant(chachmeiRole.id, action)) added++;
            for (const action of PERMISSIONS.authenticated) if (await grant(chachmeiRole.id, action)) added++;
            // וגם כל מה שהוענק ל-authenticated ידנית בפאנל ולא מופיע ברשימה כאן.
            // בלי זה הסופר-אדמין, שעבר ל-chachmei_editor, איבד הרשאות שהיו לו
            // כמשתמש רגיל - למשל אישור פרסומות בקבוצות רכישה נחסם ב-403.
            const authPerms = await strapi.db.query('plugin::users-permissions.permission').findMany({
                where: { role: authRole.id },
                select: ['action'],
            });
            for (const p of authPerms as Array<{ action: string }>) {
                if (p.action && await grant(chachmeiRole.id, p.action)) added++;
            }
        }

        let removed = 0;
        for (const action of PERMISSIONS_TO_REVOKE.public) if (await revoke(publicRole.id, action)) removed++;

        strapi.log.info(`[bootstrap] ✅ הרשאות: +${added} חדשות, -${removed} בוטלו`);
    } catch (e) {
        strapi.log.warn('[bootstrap] ensurePermissions נכשל:', e instanceof Error ? e.message : String(e));
    }
}

// סופר אדמינים קבועים - יוקצו אוטומטית בכל startup אם נרשמו ב-Strapi.
// SUPER_ADMIN_EMAIL נוסף לרשימה אם הוגדר ב-env.
const HARDCODED_SUPER_ADMINS = ['yahavanter@gmail.com'];

async function ensureSuperAdmin(strapi: Core.Strapi) {
  const envEmail = process.env.SUPER_ADMIN_EMAIL;
  const emails = Array.from(new Set(
    [...HARDCODED_SUPER_ADMINS, envEmail].filter(Boolean) as string[]
  )).map((e) => e.toLowerCase());
  if (emails.length === 0) return;
  // הסופר-אדמין מפרסם תוכן בחכמי העדה כמו כל אדמין תוכן — בלי ה-role chachmei_editor
  // השרת דוחה כל יצירה שלו ב-ch-* ב-403 (app_role לבדו לא נותן הרשאות API).
  const editorRole = await ensureChachmeiEditorRole(strapi);
  for (const email of emails) {
    try {
      const users = await strapi.db.query('plugin::users-permissions.user').findMany({
        where: { email: { $eqi: email } },
        populate: ['role'],
        limit: 1,
      });
      if (users.length === 0) {
        strapi.log.info(`[bootstrap] super_admin ממתין להרשמה: ${email}`);
        continue;
      }
      const user = users[0] as { id: number; app_role?: string; role?: { type?: string } };
      const data: Record<string, unknown> = {};
      if (user.app_role !== 'super_admin') data.app_role = 'super_admin';
      // משדרגים רק מ-authenticated (chachmei_editor הוא סופרסט שלו) — role מותאם אחר לא נדרס
      if (editorRole && (!user.role || user.role.type === 'authenticated')) data.role = editorRole.id;
      if (Object.keys(data).length > 0) {
        await strapi.db.query('plugin::users-permissions.user').update({
          where: { id: user.id },
          data,
        });
        strapi.log.info(`[bootstrap] ✅ Set super_admin for: ${email} (${Object.keys(data).join(', ')})`);
      } else {
        strapi.log.info(`[bootstrap] Already super_admin: ${email}`);
      }
    } catch (e) {
      strapi.log.warn(`[bootstrap] ensureSuperAdmin failed for ${email}:`, e);
    }
  }

  // אדמיני תוכן (app_role=ch_admin) שמונו בלי מעבר ל-chachmei_editor (למשל ישירות
  // בפאנל של Strapi) — מסמנים אותם כאדמינים באתר, אבל כל פרסום שלהם נחסם ב-403.
  if (!editorRole) return;
  try {
    const admins = await strapi.db.query('plugin::users-permissions.user').findMany({
      where: { app_role: 'ch_admin' },
      populate: ['role'],
    });
    for (const u of admins as Array<{ id: number; email?: string; role?: { type?: string } }>) {
      if (u.role && u.role.type !== 'authenticated') continue;
      await strapi.db.query('plugin::users-permissions.user').update({
        where: { id: u.id },
        data: { role: editorRole.id },
      });
      strapi.log.info(`[bootstrap] ✅ ch_admin → chachmei_editor: ${u.email}`);
    }
  } catch (e) {
    strapi.log.warn('[bootstrap] סנכרון role לאדמיני תוכן נכשל:', e);
  }
}

// מפעיל ספק OAuth של Google ב-users-permissions אם הוגדרו GOOGLE_OAUTH_CLIENT_ID/SECRET ב-env.
// השרת מעדכן את ה-grant store של ה-plugin בכל startup - אין צורך לערוך באדמין UI.
// כל ה-URLs של frontend שמותר להחזיר אליהם access_token אחרי OAuth
const ALLOWED_OAUTH_CALLBACKS = [
  'https://chachmim.gofreeil.com',
  'https://chachmei-haeda.gofreeil.com',
  'https://community.gofreeil.com',
  'https://community-il.gofreeil.com',
  'https://groups.gofreeil.com',
  'https://purchasing-groups.vercel.app',
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:5175',
  'http://localhost:5191',
];

async function ensureGoogleProvider(strapi: Core.Strapi) {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    strapi.log.info('[bootstrap] Google OAuth: GOOGLE_OAUTH_CLIENT_ID/SECRET לא מוגדרים - מדלג');
    return;
  }
  try {
    const pluginStore = strapi.store({
      type: 'plugin',
      name: 'users-permissions',
      key: 'grant',
    });
    const grant: any = (await pluginStore.get({})) ?? {};
    const before = JSON.stringify(grant.google ?? {});
    grant.google = {
      ...(grant.google ?? {}),
      enabled: true,
      icon: 'google',
      key: clientId,
      secret: clientSecret,
      callback: '/api/auth/google/callback',
      scope: ['email'],
    };
    // ביטול whitelist על redirectUri - Google כבר מוודא את ה-URI ב-Cloud Console (אבטחה כפולה)
    delete grant.google.redirectUri;
    delete grant.google.redirect_uri;
    if (JSON.stringify(grant.google) === before) {
      strapi.log.info('[bootstrap] Google OAuth: כבר מוגדר');
    } else {
      await pluginStore.set({ value: grant });
      strapi.log.info('[bootstrap] ✅ Google OAuth: הופעל/עודכן עם credentials מה-env');
    }

    // גם רשימת ה-callbacks המותרים על ה-advanced settings
    const advancedStore = strapi.store({
      type: 'plugin',
      name: 'users-permissions',
      key: 'advanced',
    });
    const advanced: any = (await advancedStore.get({})) ?? {};
    const allowed = ALLOWED_OAUTH_CALLBACKS.flatMap((o) => [
      `${o}/auth/google-callback`,
      `${o}/auth/google-callback?returnTo=%2Fprofile`,
      `${o}/auth/google-callback?returnTo=%2Fadmin`,
    ]);
    if (advanced.allowed_redirect_origins !== ALLOWED_OAUTH_CALLBACKS.join(',')) {
      await advancedStore.set({ value: { ...advanced, allowed_redirect_origins: ALLOWED_OAUTH_CALLBACKS.join(',') } });
      strapi.log.info(`[bootstrap] Allowed OAuth origins: ${ALLOWED_OAUTH_CALLBACKS.length}`);
    }
  } catch (e) {
    strapi.log.warn('[bootstrap] ensureGoogleProvider נכשל:', e instanceof Error ? e.message : String(e));
  }
}

export default {
  register({ strapi }: { strapi: Core.Strapi }) {
    // שדה string ארוך מ-255 הפיל כל כתיבה ב-500 גנרי — חותכים ורושמים ליומן (dbLimitGuard.ts)
    registerDbLimitGuard(strapi);
  },

  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    await runMigrations(strapi);
    await ensureSuperAdmin(strapi);
    await ensurePermissions(strapi);
    await ensureGoogleProvider(strapi);
    await seedPGCampaigns(strapi);
    await seedCriticismCities(strapi);
  },
};
