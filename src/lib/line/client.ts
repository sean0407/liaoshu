import "server-only";
import { createHash } from "node:crypto";
import type { OutMessage } from "../flow/runner";
import type { GraphResult, SendResult } from "../meta/client";
import type { LineQuota } from "../broadcast/types";
import { countSubrequest } from "../subrequests";
import { renderLine, type LineMessage } from "./render";

// LINE Messaging API。客戶只要給 Channel ID 和 Channel secret，
// 權杖每次用時再換（stateless token，15 分鐘有效，不限發行次數），不必請客戶產生長期權杖。

export type LineCredentials = { channelId: string; secret: string };

/** 一次最多送幾則 */
export const LINE_BATCH = 5;
/** Channel ID 和 secret 對不起來時用的代碼，沿用 Meta 的「權杖失效」，後台會提醒重新連結 */
const REVOKED = 190;

export async function lineRequest<T = Record<string, unknown>>(
  method: "GET" | "POST" | "PUT",
  path: string,
  init: { token?: string; json?: unknown; form?: Record<string, string>; headers?: Record<string, string> },
): Promise<GraphResult<T>> {
  try {
    countSubrequest();
    const res = await fetch(`https://api.line.me${path}`, {
      method,
      headers: {
        ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
        ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
      body: init.form ? new URLSearchParams(init.form) : init.json !== undefined ? JSON.stringify(init.json) : undefined,
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    const body = (await res.json().catch(() => ({}))) as T & { message?: string; error_description?: string; details?: { message?: string }[] };
    if (res.ok) return { ok: true, data: body };
    const message = [body.message ?? body.error_description ?? `HTTP ${res.status}`, body.details?.[0]?.message].filter(Boolean).join("：");
    const usedUp = res.status === 429 && message.includes("monthly limit");
    return {
      ok: false,
      error: {
        message: usedUp ? "這個月的 LINE 訊息額度用完了，到 LINE 官方帳號後台升級方案，或等下個月恢復" : message,
        code: res.status === 401 ? REVOKED : null,
        status: res.status,
        transient: res.status >= 500 || (res.status === 429 && !usedUp),
        unsure: res.status >= 500,
      },
    };
  } catch (err) {
    return { ok: false, error: { message: err instanceof Error ? err.message : "network error", code: null, status: 0, transient: true, unsure: true } };
  }
}

const tokens = new Map<string, { token: string; until: number }>();

const tokenKey = ({ channelId, secret }: LineCredentials) => createHash("sha256").update(`${channelId}:${secret}`).digest("hex");

export async function lineToken(credentials: LineCredentials): Promise<GraphResult<string>> {
  const { channelId, secret } = credentials;
  const key = tokenKey(credentials);
  const kept = tokens.get(key);
  if (kept && kept.until > Date.now()) return { ok: true, data: kept.token };
  const res = await lineRequest<{ access_token: string; expires_in: number }>("POST", "/oauth2/v3/token", {
    form: { grant_type: "client_credentials", client_id: channelId, client_secret: secret },
  });
  if (!res.ok) {
    const refused = res.error.status === 400 || res.error.status === 401;
    // 還沒開始送訊息，所以不會有「不確定有沒有送到」
    return { ok: false, error: { ...res.error, unsure: false, ...(refused ? { code: REVOKED, message: "LINE 不接受這組 Channel ID 和 Channel secret" } : {}) } };
  }
  if (tokens.size > 500) tokens.clear();
  tokens.set(key, { token: res.data.access_token, until: Date.now() + (res.data.expires_in - 120) * 1000 });
  return { ok: true, data: res.data.access_token };
}

/** 帶權杖呼叫 LINE。權杖提早失效時換一張再試一次，還是不行才算授權失效。 */
async function withToken<T>(credentials: LineCredentials, call: (token: string) => Promise<GraphResult<T>>): Promise<GraphResult<T>> {
  const token = await lineToken(credentials);
  if (!token.ok) return token;
  const res = await call(token.data);
  if (res.ok || res.error.status !== 401) return res;
  tokens.delete(tokenKey(credentials));
  const fresh = await lineToken(credentials);
  return fresh.ok ? call(fresh.data) : fresh;
}

/** 由訊息編號算出固定的重送代碼：同一則不管送幾次，LINE 只收一次 */
const retryKey = (id: string, part: string) => {
  const h = createHash("sha256").update(`${id}:${part}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

/**
 * 送出一批訊息（最多 5 則）。粉絲剛傳訊時用回覆，不佔客戶的訊息額度；回覆代碼過期了才用主動傳送。
 * 主動傳送帶固定的重送代碼，連線中斷時可以安心重送（again）。
 */
export async function sendLine(
  credentials: LineCredentials,
  to: string,
  messages: OutMessage[],
  options: { id: string; replyToken?: string; /** 回覆代碼不能用時可不可以改用主動傳送；封鎖了就不行 */ push: boolean },
): Promise<SendResult> {
  let rendered: LineMessage[];
  try {
    rendered = messages.slice(0, LINE_BATCH).map(renderLine);
  } catch {
    return { ok: false, error: { message: "按鈕的網址不正確，沒有送出", code: null, status: 0, transient: false, unsure: false } };
  }
  const done = (data: { sentMessages?: { id: string }[] }): SendResult => ({ ok: true, externalId: data.sentMessages?.[0]?.id ?? null, degraded: false });
  if (options.replyToken) {
    const res = await withToken(credentials, (token) => lineRequest("POST", "/v2/bot/message/reply", { token, json: { replyToken: options.replyToken, messages: rendered } }));
    if (res.ok) return done(res.data);
    // 只有「回覆代碼不能用了」才改用主動傳送：其他錯誤改用主動傳送也一樣不行，連線中斷則可能已經送到。
    if (!options.push || res.error.status !== 400 || !/reply token/i.test(res.error.message)) return res;
  }
  const push = (body: unknown[], part: string) =>
    withToken(credentials, (token) =>
      lineRequest("POST", "/v2/bot/message/push", { token, json: { to, messages: body }, headers: { "X-Line-Retry-Key": retryKey(options.id, part) } }),
    );
  const settle = (res: GraphResult<Record<string, unknown>>): SendResult =>
    // 409：同一個代碼先前已經收下了
    res.ok ? done(res.data) : res.error.status === 409 ? { ok: true, externalId: null, degraded: false } : { ...res, again: true };
  return settle(await push(rendered, "push"));
}

/** 同一則內容一次傳給很多人（最多 500 位）。id 固定，重送時 LINE 會認出是同一批。 */
export async function multicastLine(credentials: LineCredentials, to: string[], message: OutMessage, id: string): Promise<GraphResult<unknown>> {
  let rendered: LineMessage;
  try {
    rendered = renderLine(message);
  } catch {
    return { ok: false, error: { message: "按鈕的網址不正確，沒有送出", code: null, status: 0, transient: false, unsure: false } };
  }
  const res = await withToken(credentials, (token) =>
    lineRequest("POST", "/v2/bot/message/multicast", { token, json: { to, messages: [rendered] }, headers: { "X-Line-Retry-Key": retryKey(id, "multicast") } }),
  );
  return !res.ok && res.error.status === 409 ? { ok: true, data: {} } : res;
}

/** 這個月的訊息額度與已經用掉的則數。用掉的是 LINE 的估計值。讀不到就回傳 null。 */
export async function fetchLineQuota(credentials: LineCredentials): Promise<LineQuota | null> {
  const token = await lineToken(credentials);
  if (!token.ok) return null;
  const [quota, used] = await Promise.all([
    lineRequest<{ type: "none" | "limited"; value?: number }>("GET", "/v2/bot/message/quota", { token: token.data }),
    lineRequest<{ totalUsage: number }>("GET", "/v2/bot/message/quota/consumption", { token: token.data }),
  ]);
  if (!quota.ok || !used.ok) return null;
  return { limit: quota.data.type === "limited" ? (quota.data.value ?? 0) : null, used: used.data.totalUsage };
}

export type LineBot = { userId: string; basicId: string; displayName: string; pictureUrl?: string; chatMode: "chat" | "bot" };
export const fetchBot = (token: string) => lineRequest<LineBot>("GET", "/v2/bot/info", { token });

/** 粉絲的顯示名稱。沒加好友或封鎖的人查不到 */
export async function fetchLineName(credentials: LineCredentials, userId: string): Promise<string | null> {
  const token = await lineToken(credentials);
  if (!token.ok) return null;
  const res = await lineRequest<{ displayName?: string }>("GET", `/v2/bot/profile/${encodeURIComponent(userId)}`, { token: token.data });
  return res.ok ? (res.data.displayName ?? null) : null;
}
