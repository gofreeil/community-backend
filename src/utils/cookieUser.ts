/**
 * המשתמש המחובר לפי העוגייה המשותפת gofreeil-auth (httpOnly, .gofreeil.com) או Bearer.
 * לנקודות קצה שכל אתרי הרשת קוראים להן מהדפדפן (site-edit, push), עם auth: false בנתיב.
 * null = אורח / טוקן פגום / חסום.
 */
const USER = 'plugin::users-permissions.user';
const AUTH_COOKIE = 'gofreeil-auth';

export async function currentUser(ctx: any): Promise<any | null> {
  const header = String(ctx.request.header?.authorization ?? '');
  const token = ctx.cookies.get(AUTH_COOKIE) || (header.startsWith('Bearer ') ? header.slice(7).trim() : '');
  if (!token) return null;
  try {
    const payload = await strapi.plugin('users-permissions').service('jwt').verify(token);
    if (!payload?.id) return null;
    const user = await strapi.db.query(USER).findOne({ where: { id: payload.id } });
    return user && !user.blocked ? user : null;
  } catch {
    return null;
  }
}
