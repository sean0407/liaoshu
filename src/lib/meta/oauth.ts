import { appUrl } from "../app-url";
import "server-only";
import { countSubrequest } from "../subrequests";
import { GRAPH_VERSION, graphRequest, type GraphResult } from "./client";

// 用 Facebook Login 連結粉專與其綁定的 Instagram 專業帳號。
// 需要環境變數 META_APP_ID、META_APP_SECRET；沒設定時後台只開放模擬帳號。

export const META_SCOPES = [
  "pages_show_list",
  "pages_manage_metadata",
  "pages_read_engagement",
  "pages_manage_engagement",
  "pages_messaging",
  "instagram_basic",
  "instagram_manage_comments",
  "instagram_manage_messages",
  "business_management",
];

/** 粉專要訂閱的 Webhook 欄位：feed 是貼文留言，其餘是 Messenger 訊息 */
export const PAGE_SUBSCRIBED_FIELDS = ["feed", "messages", "messaging_postbacks"];

export function metaConfigured(): boolean {
  return Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET && process.env.META_WEBHOOK_VERIFY_TOKEN);
}

export function redirectUri(): string {
  return `${appUrl()}/api/meta/callback`;
}

export function buildLoginUrl(state: string): string {
  const url = new URL(`https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`);
  url.searchParams.set("client_id", process.env.META_APP_ID ?? "");
  url.searchParams.set("redirect_uri", redirectUri());
  url.searchParams.set("state", state);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", META_SCOPES.join(","));
  return url.toString();
}

type TokenResponse = { access_token?: string; expires_in?: number; error?: { message?: string } };

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const url = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  countSubrequest();
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  return (await res.json().catch(() => ({}))) as TokenResponse;
}

/** 授權碼換成長效使用者權杖 */
export async function exchangeCode(code: string): Promise<string | null> {
  const appId = process.env.META_APP_ID ?? "";
  const appSecret = process.env.META_APP_SECRET ?? "";
  const short = await tokenRequest({
    client_id: appId,
    client_secret: appSecret,
    redirect_uri: redirectUri(),
    code,
  });
  if (!short.access_token) return null;
  const long = await tokenRequest({
    grant_type: "fb_exchange_token",
    client_id: appId,
    client_secret: appSecret,
    fb_exchange_token: short.access_token,
  });
  return long.access_token ?? short.access_token;
}

/** 授權的 Facebook 使用者在這個 App 的專屬 ID（處理資料刪除請求時用來找出他連結的帳號） */
export async function fetchUserId(userToken: string): Promise<string | null> {
  const result = await graphRequest<{ id?: string }>("GET", "/me", userToken, undefined, { fields: "id" });
  return result.ok && typeof result.data.id === "string" ? result.data.id : null;
}

export type ManagedPage = {
  id: string;
  name: string;
  accessToken: string;
  pictureUrl: string | null;
  instagram: { id: string; username: string | null; name: string | null; pictureUrl: string | null } | null;
};

type AccountsResponse = {
  data?: {
    id: string;
    name: string;
    access_token?: string;
    picture?: { data?: { url?: string } };
    instagram_business_account?: { id: string; username?: string; name?: string; profile_picture_url?: string };
  }[];
};

/** 列出使用者授權管理的粉專，以及各粉專綁定的 Instagram 專業帳號 */
export async function listManagedPages(userToken: string): Promise<ManagedPage[]> {
  const res = await graphRequest<AccountsResponse>("GET", "/me/accounts", userToken, undefined, {
    fields: "id,name,access_token,picture{url},instagram_business_account{id,username,name,profile_picture_url}",
    limit: "100",
  });
  if (!res.ok) return [];
  return (res.data.data ?? [])
    .filter((p) => p.access_token)
    .map((p) => ({
      id: p.id,
      name: p.name,
      accessToken: p.access_token!,
      pictureUrl: p.picture?.data?.url ?? null,
      instagram: p.instagram_business_account
        ? {
            id: p.instagram_business_account.id,
            username: p.instagram_business_account.username ?? null,
            name: p.instagram_business_account.name ?? null,
            pictureUrl: p.instagram_business_account.profile_picture_url ?? null,
          }
        : null,
    }));
}

/** 讓粉專把留言與訊息事件送到這個 App 的 Webhook */
export function subscribePage(pageId: string, pageToken: string): Promise<GraphResult<{ success?: boolean }>> {
  return graphRequest("POST", `/${pageId}/subscribed_apps`, pageToken, undefined, {
    subscribed_fields: PAGE_SUBSCRIBED_FIELDS.join(","),
  });
}

export function unsubscribePage(pageId: string, pageToken: string): Promise<GraphResult<{ success?: boolean }>> {
  return graphRequest("DELETE", `/${pageId}/subscribed_apps`, pageToken);
}
