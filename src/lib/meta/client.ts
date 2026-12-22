import "server-only";
import { countSubrequest } from "../subrequests";
import type { OutMessage } from "../flow/runner";
import { isRich, renderMessage } from "./render";
import type { MetaPlatform } from "../platforms";

// Meta Graph API 發送端（graph.facebook.com）。Instagram 用商家授權的權杖，粉專用粉專權杖。
// 端點與參數依官方文件 v27.0；尚未以真實帳號驗證，上線前請用測試帳號走過一次。

export const GRAPH_VERSION = "v27.0";
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;

export type GraphError = { message: string; code: number | null; status: number; transient: boolean; /** 連線中斷，不知道平台有沒有收到 */ unsure: boolean };
export type GraphResult<T> = { ok: true; data: T } | { ok: false; error: GraphError };

// 這些錯誤碼代表暫時性問題或流量限制，稍後重試可能成功。
const TRANSIENT_CODES = new Set([1, 2, 4, 17, 32, 341, 613, 80006]);

export async function graphRequest<T = Record<string, unknown>>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  token: string,
  body?: Record<string, unknown>,
  query?: Record<string, string>,
): Promise<GraphResult<T>> {
  const url = new URL(`${GRAPH}${path}`);
  for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
  try {
    countSubrequest();
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    const json = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number } } & T;
    if (!res.ok || json.error) {
      const code = json.error?.code ?? null;
      return {
        ok: false,
        error: {
          message: json.error?.message ?? `HTTP ${res.status}`,
          code,
          status: res.status,
          transient: res.status >= 500 || res.status === 429 || (code !== null && TRANSIENT_CODES.has(code)),
          // Meta 自己出錯時，要求可能已經送進去了。
          unsure: res.status >= 500,
        },
      };
    }
    return { ok: true, data: json };
  } catch (err) {
    return {
      ok: false,
      error: { message: err instanceof Error ? err.message : "network error", code: null, status: 0, transient: true, unsure: true },
    };
  }
}

export type Outgoing =
  | { kind: "public_reply"; commentId: string; text: string }
  | { kind: "private_reply"; commentId: string; message: OutMessage }
  | { kind: "dm"; recipientId: string; message: OutMessage };

export type SendResult = { ok: true; externalId: string | null; degraded: boolean } | { ok: false; error: GraphError; /** 就算不確定有沒有送到，重送也不會重複 */ again?: boolean };

export async function sendOutgoing(account: { platform: MetaPlatform; externalId: string }, token: string, out: Outgoing): Promise<SendResult> {
  const { platform } = account;
  if (out.kind === "public_reply") {
    // Instagram：POST /{comment-id}/replies；Facebook：POST /{comment-id}/comments
    const edge = platform === "instagram" ? "replies" : "comments";
    const res = await graphRequest<{ id?: string }>("POST", `/${out.commentId}/${edge}`, token, { message: out.text });
    return res.ok ? { ok: true, externalId: res.data.id ?? null, degraded: false } : res;
  }

  const recipient = out.kind === "private_reply" ? { comment_id: out.commentId } : { id: out.recipientId };
  const post = (plain: boolean) =>
    graphRequest<{ message_id?: string }>("POST", `/${account.externalId}/messages`, token, {
      recipient,
      ...(out.kind === "dm" ? { messaging_type: "RESPONSE" } : {}),
      message: renderMessage(platform, out.message, plain),
    });

  let res = await post(false);
  let degraded = false;
  // 平台拒收按鈕或快速回覆時，改用純文字再送一次，至少讓顧客收到內容。
  if (!res.ok && !res.error.transient && isRich(out.message)) {
    res = await post(true);
    degraded = res.ok;
  }
  return res.ok ? { ok: true, externalId: res.data.message_id ?? null, degraded } : res;
}

export type Profile = { username: string | null; name: string | null; isFollower: boolean | null };

/**
 * 查詢顧客資料。Instagram 只有在對方傳過訊息（或點過按鈕）之後才查得到，
 * 只留過言的人會回「需要使用者同意」的錯誤，這時回傳 null。
 */
export async function fetchProfile(platform: MetaPlatform, token: string, userId: string): Promise<Profile | null> {
  if (platform === "instagram") {
    const res = await graphRequest<{ name?: string; username?: string; is_user_follow_business?: boolean }>(
      "GET",
      `/${userId}`,
      token,
      undefined,
      { fields: "name,username,is_user_follow_business" },
    );
    if (!res.ok) return null;
    return {
      username: res.data.username ?? null,
      name: res.data.name ?? null,
      isFollower: typeof res.data.is_user_follow_business === "boolean" ? res.data.is_user_follow_business : null,
    };
  }
  const res = await graphRequest<{ first_name?: string; last_name?: string }>("GET", `/${userId}`, token, undefined, {
    fields: "first_name,last_name",
  });
  if (!res.ok) return null;
  const name = [res.data.last_name, res.data.first_name].filter(Boolean).join("");
  return { username: null, name: name || null, isFollower: null };
}
