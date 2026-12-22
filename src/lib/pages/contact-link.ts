import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { appUrl } from "../app-url";
import type { Db } from "../db/client";

// 留言後私訊的活動頁連結：帶一個一次性代碼，讓留言的人和活動裡留下的信箱接成同一位粉絲。
// 第一個打開的瀏覽器領走代碼，之後把連結轉傳給別人，別人不會被當成同一位。資料庫只存雜湊。

const TOKEN = /^[A-Za-z0-9_-]{32}$/;
const SLUG = /^[a-z0-9]{6,40}$/;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(24).toString("base64url");

export type LinkPlatform = "instagram" | "facebook";
/** 畫面記住自己領到的是哪一個。ref 只是用來指認，沒有 cookie 裡的代碼就沒有用。 */
export type Linked = { platform: LinkPlatform; name: string | null; ref: string };
const claimRef = (claim: string) => hash(`ref:${claim}`).slice(0, 16);

export const pageUrl = (slug: string) => `${appUrl()}/p/${slug}`;

/** 活動現在能不能參加。讀不到時丟出錯誤，讓訊息留著下次再送。 */
export async function pageOpen(db: Db, id: string, now = Date.now()): Promise<boolean> {
  const { data, error } = await db.from("activity_pages").select("status, ends_at").eq("id", id).maybeSingle();
  if (error) throw new Error(`無法讀取活動：${error.message}`);
  return data?.status === "live" && (!data.ends_at || Date.parse(data.ends_at) > now);
}

/** 送出私訊的當下才建立。建不成就給一般的活動網址，粉絲照樣能參加，只是不會自動接起來。 */
export async function personalPageUrl(db: Db, contact: { workspace_id: string; contact_id: string }, page: { id: string; slug: string }): Promise<string> {
  const token = newToken();
  const { error } = await db.from("contact_links").insert({ ...contact, page_id: page.id, token_hash: hash(token) });
  if (error) console.error("[links] 無法建立一次性連結：", error.message);
  return error ? pageUrl(page.slug) : `${pageUrl(page.slug)}?from=${token}`;
}

/** 粉絲打開頁面時領走代碼。回傳要放進瀏覽器的新代碼；已經被領走、過期或不是這個活動的，回傳 null。 */
export async function claimLink(db: Db, slug: string, token: string): Promise<{ claim: string; platform: LinkPlatform } | null> {
  if (!SLUG.test(slug) || !TOKEN.test(token)) return null;
  const claim = newToken();
  const { data, error } = await db.rpc("claim_contact_link", { p_token_hash: hash(token), p_slug: slug, p_claim_hash: hash(claim) });
  if (error) throw new Error(`無法領取連結：${error.message}`);
  return data ? { claim, platform: data as LinkPlatform } : null;
}

/** 給畫面看的部分，不含內部編號 */
export async function linkedFrom(db: Db, slug: string, claim: string | undefined): Promise<Linked | undefined> {
  const found = await claimedContact(db, slug, claim).catch(() => null);
  return found ? { platform: found.platform, name: found.name, ref: found.ref } : undefined;
}

export const claimByRef = (claims: string[], ref: string | undefined) => (ref ? claims.find((claim) => claimRef(claim) === ref) : undefined);

/** 這個瀏覽器領走的代碼是哪一位留言的人 */
export async function claimedContact(db: Db, slug: string, claim: string | undefined): Promise<(Linked & { contactId: string }) | null> {
  if (!claim || !SLUG.test(slug) || !TOKEN.test(claim)) return null;
  const { data, error } = await db.rpc("contact_of_claim", { p_claim_hash: hash(claim), p_slug: slug });
  if (error) throw new Error(`無法讀取連結：${error.message}`);
  const found = data?.[0];
  return found ? { contactId: found.contact_id, platform: found.platform as LinkPlatform, name: found.name, ref: claimRef(claim) } : null;
}

/** 代碼 7 天就失效，領走後再用 7 天；都過了就刪掉 */
export async function purgeLinks(db: Db, now: Date): Promise<void> {
  const { error } = await db.from("contact_links").delete().lt("created_at", new Date(now.getTime() - 14 * 86_400_000).toISOString());
  if (error) throw new Error(error.message);
}
