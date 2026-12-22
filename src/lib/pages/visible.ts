import type { AdminDb } from "../supabase/admin";

export const SLUG = /^[a-z0-9]{6,40}$/;

/**
 * 這個活動網址能不能打開。給 proxy 用：頁面開始傳送後狀態碼就固定是 200，
 * 草稿與不存在的網址要在那之前擋下，才會是真正的 404。
 */
export async function isPageVisible(db: AdminDb, slug: string): Promise<boolean> {
  if (!SLUG.test(slug)) return false;
  const { data, error } = await db.from("activity_pages").select("id").eq("slug", slug).neq("status", "draft").maybeSingle();
  if (error) throw new Error(error.message);
  return data !== null;
}
