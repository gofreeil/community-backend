/**
 * אזהרת SMS לפני שאתר חיצוני (חירות TV) מוחק טיוטה של משתמש (2026-12-10, בקשת המשתמש).
 * ב-TV, עריכה של סרטון שומרת את הקובץ הקודם כטיוטה, וטיוטה כזו נמחקת אחרי שבוע. לפני המחיקה בעל הערוץ מקבל SMS
 * עם קישור לטיוטה שלו, ממספר הטלפון של הרשת (utils/sms.ts), כמו בהזמנות (utils/externalInvite.ts).
 *
 * כללי בטיחות (אותם שיקולים כמו בהזמנות):
 *   * הטקסט נקבע כאן. מהאתר מגיעים רק מספרים (כמה טיוטות, בעוד כמה שעות) ונתיב באתר עצמו, שנבדק תו-תו:
 *     בקשה חתומה לא יכולה לשלוח טקסט חופשי או קישור לאתר אחר.
 *   * הנייד: של המשתמש ביוצאים לחירות (hubUserId), ואם אין שם - מה שהאתר שלח. רק ניידים של מפעילים ישראליים.
 *   * ריסון: עד 3 הודעות ביממה לאותו נייד, ותקרה יומית לכל האתרים. הניידים נשמרים כ-HMAC בלבד.
 *
 * קובץ זה לוגיקה טהורה (בלי strapi), כדי שאפשר לבדוק אותו לבד.
 */
import { DAY_MS } from './externalInvite';

export const MAX_COUNT = 20;
export const MAX_HOURS = 168;

export interface DraftWarningLimits {
    /** הודעות לאותו נייד ב-24 שעות */
    perPhoneDay: number;
    /** הודעות מכל האתרים ב-24 שעות */
    globalDay: number;
}

export function draftWarningLimits(env: Record<string, string | undefined> = process.env): DraftWarningLimits {
    const num = (v: string | undefined, fallback: number): number => {
        const n = Math.trunc(Number(v));
        return Number.isFinite(n) && n > 0 ? n : fallback;
    };
    return {
        perPhoneDay: num(env.EXTERNAL_DRAFT_WARNING_MAX_PER_PHONE_DAY, 3),
        globalDay: num(env.EXTERNAL_DRAFT_WARNING_GLOBAL_MAX_PER_DAY, 100),
    };
}

/** מספר שלם בטווח [1, max], אחרת 0 */
function intIn(value: unknown, max: number): number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max ? value : 0;
}

export const cleanCount = (value: unknown): number => intIn(value, MAX_COUNT);
export const cleanHours = (value: unknown): number => intIn(value, MAX_HOURS);
export const cleanHubUserId = (value: unknown): number => intIn(typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value) ? Number(value) : value, 2_000_000_000);

/**
 * הקישור שב-SMS: הכתובת של האתר (מקישור ההזמנה שלו, כך שמעבר דומיין משנה גם אותו) + נתיב שהאתר שלח.
 * הנתיב: אותיות לטיניות, ספרות, / _ . - בלבד, בלי "..", ולכל היותר ?id=<מספר>. '' = לא תקין.
 */
export function draftLink(siteUrl: string, path: unknown): string {
    if (typeof path !== 'string' || !/^\/[A-Za-z0-9/_.-]{1,80}(\?id=[1-9]\d{0,9})?$/.test(path) || path.includes('..') || path.startsWith('//')) {
        return '';
    }
    let origin: string;
    try {
        const u = new URL(siteUrl);
        if (u.protocol !== 'https:') return '';
        origin = u.origin;
    } catch {
        return '';
    }
    return origin + path;
}

/** ai-ready = בקשת עריכה שחיכתה בתור (בגלל עומס) בוצעה */
export function aiReadyText(siteName: string, link: string): string {
    return `${siteName}: בקשת העריכה שלך בסטודיו בוצעה. כנס להפעיל אותה (נשמרת 48 שעות):\n${link}`;
}

/** post-fee = פוסט עסקי שהסורק הסתיר (count = המחיר ב-₪); post-pay = ההנהלה חוזרת להשלים את העסקה */
export function postFeeText(siteName: string, kind: 'post-fee' | 'post-pay' | 'post-lead', price: number, link: string): string {
    // post-lead = להנהלה: בעל פוסט עסקי השאיר פרטים וממתין לחזרה
    if (kind === 'post-lead') {
        return `${siteName}: משתמש השאיר פרטים על פוסט עסקי (${price} ₪) וממתין שתחזרו אליו:\n${link}`;
    }
    return kind === 'post-pay'
        ? `${siteName}: ההנהלה חוזרת אליך להשלמת העסקה: הצגת הפוסט העסקי שלך עולה ${price} ₪. הפרטים והצעדים הבאים:\n${link}`
        : `${siteName}: הפוסט שלך נראה כפוסט עסקי ולכן הוא מוסתר עד אישור ההנהלה. הצגתו עולה ${price} ₪. השאר פרטים ונחזור אליך להשלמת העסקה:\n${link}`;
}

/** publish = פוסט שלא פורסם (הפעולה: להחליף סטטוס); אחרת טיוטת המקור של סרטון שנערך (הפעולה: להוריד) */
export function draftWarningText(siteName: string, count: number, hours: number, link: string, publish = false): string {
    const when = `בעוד ${hours} שעות`;
    if (publish) {
        const you = count === 1 ? 'יש לך פוסט בסטטוס טיוטה. יש להחליף לו סטטוס, אחרת הוא יימחק' : `יש לך ${count} פוסטים בסטטוס טיוטה. יש להחליף להם סטטוס, אחרת הם יימחקו`;
        return `${siteName}: המערכת מבצעת אופטימיזציה, ולכן פוסטים בסטטוס טיוטה לא נשארים באתר. ${you} ${when}:\n${link}`;
    }
    const what = count === 1
        ? `סרטון בסטטוס טיוטא בערוץ שלך יימחק מהאתר ${when}. עליך להורידו ולאכסנו מחוץ לאתר:`
        : `${count} סרטונים בסטטוס טיוטא בערוץ שלך יימחקו מהאתר ${when}. עליך להוריד אותם ולאכסן אותם מחוץ לאתר:`;
    return `${siteName}: ${what}\n${link}`;
}

export interface DraftWarningState {
    /** מפתח נייד (HMAC) → זמני ההודעות אליו ביממה האחרונה */
    phones: Record<string, number[]>;
    /** כל ההודעות ביממה האחרונה */
    sent: number[];
}

export type DraftWarningDenied = 'phone_limit' | 'global_limit';

const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** מנרמל את מה שנשמר במאגר (גם אם ריק או פגום) ומוחק את מה שעבר יותר מיממה */
export function loadDraftWarningState(raw: unknown, now: number): DraftWarningState {
    const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof DraftWarningState, unknown>>;
    const fresh = (list: unknown): number[] => (Array.isArray(list) ? list : []).filter((t): t is number => isTime(t) && now - t < DAY_MS);
    const state: DraftWarningState = { phones: Object.create(null), sent: fresh(src.sent) };
    if (src.phones && typeof src.phones === 'object') {
        for (const [k, list] of Object.entries(src.phones as Record<string, unknown>)) {
            const times = fresh(list);
            if (times.length) state.phones[k] = times;
        }
    }
    return state;
}

/** בודק את המגבלות ואם מותר - רושם את ההודעה ב-now. */
export function reserveDraftWarning(
    raw: unknown,
    phone: string,
    now: number,
    limits: DraftWarningLimits,
): { ok: true; state: DraftWarningState } | { ok: false; error: DraftWarningDenied } {
    const state = loadDraftWarningState(raw, now);
    if ((state.phones[phone] ?? []).length >= limits.perPhoneDay) return { ok: false, error: 'phone_limit' };
    if (state.sent.length >= limits.globalDay) return { ok: false, error: 'global_limit' };
    state.phones[phone] = [...(state.phones[phone] ?? []), now];
    state.sent.push(now);
    return { ok: true, state };
}

/** השליחה נכשלה: מבטל את הרישום שנעשה ב-at, כדי שהאתר יוכל לנסות שוב. */
export function releaseDraftWarning(raw: unknown, phone: string, at: number, now: number): DraftWarningState {
    const state = loadDraftWarningState(raw, now);
    const dropOne = (list: number[]): number[] => {
        const i = list.indexOf(at);
        return i < 0 ? list : [...list.slice(0, i), ...list.slice(i + 1)];
    };
    const left = dropOne(state.phones[phone] ?? []);
    if (left.length) state.phones[phone] = left;
    else delete state.phones[phone];
    state.sent = dropOne(state.sent);
    return state;
}
