import "server-only";
import { appUrl } from "../app-url";
import { countSubrequest } from "../subrequests";
import { GRAPH_VERSION, graphRequest, type GraphResult } from "./client";
import type { MetaPlatform } from "../platforms";

// 商家連結帳號的兩條路，各用一組在 Meta 後台設定好的登入設定（權限寫在設定裡，不在網址上）：
// - Instagram：Unified Login。不需要粉專，換到的權杖可以用在商家選的每個 Instagram 專業帳號。
// - Facebook 粉專：商家用 Facebook Login for Business，換到使用者權杖，再取得各粉專自己的權杖。
// 沒設定時後台只開放模擬帳號。

const CONFIG = { instagram: "META_IG_CONFIG_ID", facebook: "META_FB_CONFIG_ID" } as const;

const SUBSCRIBED_FIELDS: Record<MetaPlatform, string> = {
  instagram: "comments,live_comments,messages,messaging_postbacks",
  facebook: "feed,messages,messaging_postbacks",
};

export function metaConfigured(platform: MetaPlatform): boolean {
  const { META_APP_ID, META_APP_SECRET, META_WEBHOOK_VERIFY_TOKEN } = process.env;
  return Boolean(META_APP_ID && META_APP_SECRET && META_WEBHOOK_VERIFY_TOKEN && process.env[CONFIG[platform]]);
}

const redirectUri = () => `${appUrl()}/api/meta/callback`;

export function buildLoginUrl(platform: MetaPlatform, state: string): string {
  const url = new URL("https://www.facebook.com/dialog/oauth");
  const params = {
    client_id: process.env.META_APP_ID ?? "",
    config_id: process.env[CONFIG[platform]] ?? "",
    redirect_uri: redirectUri(),
    response_type: "code",
    state,
    // 同時顯示用 Facebook 或 Instagram 登入的選項
    ...(platform === "instagram" ? { prompt: "login" } : { override_default_response_type: "true" }),
  };
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

type TokenResponse = { access_token?: string; expires_in?: number };
export type UserToken = { token: string; expiresAt: string | null };

async function tokenRequest(params: Record<string, string>): Promise<UserToken | null> {
  const url = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token`);
  const secrets = { client_id: process.env.META_APP_ID ?? "", client_secret: process.env.META_APP_SECRET ?? "" };
  for (const [k, v] of Object.entries({ ...secrets, ...params })) url.searchParams.set(k, v);
  countSubrequest();
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15_000) }).catch(() => null);
  const body = (await res?.json().catch(() => null)) as TokenResponse | null;
  if (!body?.access_token) return null;
  return { token: body.access_token, expiresAt: body.expires_in ? new Date(Date.now() + body.expires_in * 1000).toISOString() : null };
}

/** 授權碼換成權杖。Unified Login 的文件沒有帶 redirect_uri，不被接受時再照一般寫法帶一次。 */
export async function exchangeCode(platform: MetaPlatform, code: string): Promise<UserToken | null> {
  if (platform === "instagram") return (await tokenRequest({ code })) ?? (await tokenRequest({ code, redirect_uri: redirectUri() }));
  const short = await tokenRequest({ code, redirect_uri: redirectUri() });
  if (!short) return null;
  // 用長效使用者權杖取得的粉專權杖不會過期。換不到就算失敗：短效的過一兩個小時就不能用，連上了也只是騙人。
  return tokenRequest({ grant_type: "fb_exchange_token", fb_exchange_token: short.token });
}

/** 授權的人在這個 App 的專屬 ID（處理資料刪除請求時用來找出他連結的帳號） */
export async function fetchUserId(token: string): Promise<string | null> {
  const result = await graphRequest<{ id?: string }>("GET", "/me", token, undefined, { fields: "id" });
  return result.ok && typeof result.data.id === "string" ? result.data.id : null;
}

export type GrantedAccount = { externalId: string; name: string; username: string | null; avatar: string | null; token: string; expiresAt: string | null };

/** 一頁一頁讀完。授權超過 300 個帳號的不處理。 */
async function readAll<T>(path: string, token: string, fields: string): Promise<T[] | null> {
  const all: T[] = [];
  let after: string | undefined;
  for (let page = 0; page < 3; page += 1) {
    const res = await graphRequest<{ data?: T[]; paging?: { next?: string; cursors?: { after?: string } } }>("GET", path, token, undefined, { fields, limit: "100", ...(after ? { after } : {}) });
    if (!res.ok) return null;
    all.push(...(res.data.data ?? []));
    after = res.data.paging?.next ? res.data.paging.cursors?.after : undefined;
    if (!after) break;
  }
  return all;
}

/** 商家授權了哪些帳號。讀取失敗時回傳 null，和「一個都沒選」分開。 */
export async function listAccounts(platform: MetaPlatform, user: UserToken): Promise<GrantedAccount[] | null> {
  if (platform === "instagram") {
    const found = await readAll<{ id: string; username?: string }>("/me/assigned_instagram_accounts", user.token, "id,username");
    return found && found.map((a) => ({ externalId: a.id, name: a.username ?? "Instagram", username: a.username ?? null, avatar: null, token: user.token, expiresAt: user.expiresAt }));
  }
  type Page = { id: string; name: string; access_token?: string; picture?: { data?: { url?: string } } };
  const found = await readAll<Page>("/me/accounts", user.token, "id,name,access_token,picture{url}");
  return found && found.flatMap((p) => (p.access_token ? [{ externalId: p.id, name: p.name, username: null, avatar: p.picture?.data?.url ?? null, token: p.access_token, expiresAt: null }] : []));
}

/** 讓這個帳號的留言與訊息送到我們的 Webhook */
export const subscribeAccount = (platform: MetaPlatform, id: string, token: string): Promise<GraphResult<{ success?: boolean }>> =>
  graphRequest("POST", `/${id}/subscribed_apps`, token, undefined, { subscribed_fields: SUBSCRIBED_FIELDS[platform] });

export const unsubscribeAccount = (id: string, token: string): Promise<GraphResult<{ success?: boolean }>> => graphRequest("DELETE", `/${id}/subscribed_apps`, token);
