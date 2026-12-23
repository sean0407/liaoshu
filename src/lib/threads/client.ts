import "server-only";
import type { GraphResult, SendResult } from "../meta/client";
import { countSubrequest } from "../subrequests";

// Threads API（graph.threads.com）。只有公開回覆，官方沒有私訊。
// 端點與參數依官方文件（2026 年 12 月）；尚未以真實帳號驗證，上線前請用測試人員帳號走過一次。

const HOST = "https://graph.threads.com";

/** 權杖照文件放在 access_token 參數；POST 放在內容裡，不留在網址上 */
export async function threadsRequest<T>(method: "GET" | "POST", path: string, params: Record<string, string>): Promise<GraphResult<T>> {
  const url = new URL(`${HOST}${path}`);
  const query = new URLSearchParams(params);
  if (method === "GET") url.search = query.toString();
  try {
    countSubrequest();
    const res = await fetch(url, { method, ...(method === "POST" ? { body: query } : {}), signal: AbortSignal.timeout(15_000), cache: "no-store" });
    type Failure = { error?: { message?: string; code?: number }; error_message?: string };
    const json = (await res.json().catch(() => ({}))) as T & Failure;
    // error_message 不能拿來判斷失敗：查內容狀態時，成功的回應裡也有這個欄位
    if (res.ok && !json.error) return { ok: true, data: json };
    // 錯誤代碼文件沒寫齊：401 一律當成授權失效（和 Meta 的 190 相同）
    const code = json.error?.code ?? (res.status === 401 ? 190 : null);
    const transient = res.status >= 500 || res.status === 429 || (code !== null && [1, 2, 4, 17, 32, 613].includes(code));
    return { ok: false, error: { message: json.error?.message ?? json.error_message ?? `HTTP ${res.status}`, code, status: res.status, transient, unsure: res.status >= 500 } };
  } catch (err) {
    // 錯誤訊息可能帶著網址，網址裡有權杖，不寫進紀錄
    const timeout = err instanceof Error && err.name === "TimeoutError";
    return { ok: false, error: { message: timeout ? "Threads 沒有回應" : "連不上 Threads", code: null, status: 0, transient: true, unsure: true } };
  }
}

const POLLS = 3;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 公開回覆一則 Threads 回覆：先建立內容，準備好了再發佈。
 * 發佈前一定先用 save 記下內容編號：已經發佈過的編號再發佈一次，Threads 會回傳同一則，所以失敗後重試不會重複貼出。
 */
export async function sendThreadsReply(token: string, out: { replyTo: string; text: string; container?: string; save: (container: string) => Promise<boolean> }, pause = 1500): Promise<SendResult> {
  let { container } = out;
  if (!container) {
    const created = await threadsRequest<{ id?: string }>("POST", "/v1.0/me/threads", { media_type: "TEXT", text: out.text, reply_to_id: out.replyTo, access_token: token });
    // 還沒發佈，重新建立不會有人看到
    if (!created.ok) return { ...created, again: true };
    container = created.data.id && String(created.data.id);
    if (!container || !(await out.save(container))) return failed("暫時無法送出", true);
  }
  for (let poll = 0; ; poll += 1) {
    const state = await threadsRequest<{ status?: string; error_message?: string }>("GET", `/v1.0/${container}`, { fields: "status,error_message", access_token: token });
    if (!state.ok) return { ...state, again: true };
    const { status } = state.data;
    if (status === "FINISHED" || status === "PUBLISHED") break;
    if (status === "ERROR" || status === "EXPIRED") return failed(`Threads 沒有接受這則回覆${state.data.error_message ? `：${state.data.error_message}` : ""}`, false);
    if (poll + 1 >= POLLS) return failed("Threads 還在處理這則回覆，稍後會再試", true);
    await wait(pause);
  }
  const published = await threadsRequest<{ id?: string }>("POST", "/v1.0/me/threads_publish", { creation_id: container, access_token: token });
  return published.ok ? { ok: true, externalId: published.data.id ? String(published.data.id) : null, degraded: false } : { ...published, again: true };
}

const failed = (message: string, transient: boolean): SendResult => ({ ok: false, error: { message, code: null, status: 0, transient, unsure: false }, again: transient });
