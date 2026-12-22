import { randomBytes } from "node:crypto";
import { vi } from "vitest";
import { packCredentials } from "@/lib/line/credentials";
import { signLinePayload } from "@/lib/line/webhook";
import { admin } from "./db";

// 假的 LINE：攔下送往 api.line.me 的要求，其他（資料庫）照常連線。

export type LineCall = { method: string; path: string; body: Record<string, unknown> | null; form: Record<string, string>; retryKey: string | null };
export type LineAnswer = (call: LineCall) => { status?: number; json: unknown } | "offline" | undefined;

const realFetch = globalThis.fetch;
export const hex = (bytes: number) => randomBytes(bytes).toString("hex");
export const lineUser = () => `U${hex(16)}`;
export const newCredentials = () => ({ channelId: String(1_000_000_000 + Math.floor(Math.random() * 8_999_999_999)).slice(0, 10), secret: hex(16) });

/** 一個什麼都設定好的官方帳號；answer 有回東西時以它為準 */
export function fakeLine(answer: LineAnswer = () => undefined, bot: { userId: string; displayName?: string } = { userId: lineUser() }) {
  const calls: LineCall[] = [];
  const state = { endpoint: null as string | null, active: true };
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.hostname !== "api.line.me") return realFetch(input, init);
    const form = init?.body instanceof URLSearchParams ? Object.fromEntries(init.body) : {};
    const call: LineCall = {
      method: init?.method ?? "GET",
      path: url.pathname,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
      form,
      retryKey: new Headers(init?.headers).get("X-Line-Retry-Key"),
    };
    calls.push(call);
    const result = answer(call);
    if (result === "offline") throw new TypeError("fetch failed");
    if (result) return Response.json(result.json, { status: result.status ?? 200 });
    const at = `${call.method} ${call.path}`;
    if (at === "POST /oauth2/v3/token") return Response.json({ token_type: "Bearer", access_token: `token-${form.client_id}`, expires_in: 900 });
    if (at === "GET /v2/bot/info") return Response.json({ userId: bot.userId, basicId: "@123abcde", displayName: bot.displayName ?? "小安咖啡", chatMode: "chat", markAsReadMode: "auto" });
    if (at === "PUT /v2/bot/channel/webhook/endpoint") {
      state.endpoint = String(call.body!.endpoint);
      return Response.json({});
    }
    if (at === "GET /v2/bot/channel/webhook/endpoint") return state.endpoint ? Response.json({ endpoint: state.endpoint, active: state.active }) : Response.json({ message: "Not found" }, { status: 404 });
    if (at === "POST /v2/bot/channel/webhook/test") return Response.json({ success: true, timestamp: new Date().toISOString(), statusCode: 200, reason: "OK", detail: "200" });
    if (call.path.startsWith("/v2/bot/profile/")) return Response.json({ userId: call.path.split("/").at(-1), displayName: "小美" });
    if (at === "GET /v2/bot/message/quota") return Response.json({ type: "limited", value: 200 });
    if (at === "GET /v2/bot/message/quota/consumption") return Response.json({ totalUsage: 150 });
    if (at === "POST /v2/bot/message/multicast") return Response.json({});
    if (/\/message\/(reply|push)$/.test(call.path)) return Response.json({ sentMessages: [{ id: hex(8) }] });
    throw new Error(`沒有準備這個要求：${at}`);
  });
  return { calls, state, sent: () => calls.filter((c) => /\/message\/(reply|push|multicast)$/.test(c.path)) };
}

export const lineError = (status: number, message: string) => ({ status, json: { message } });

/** 已經連好的官方帳號 */
export async function lineChannel(workspaceId: string) {
  const credentials = newCredentials();
  const { data, error } = await admin
    .from("channels")
    .insert({ workspace_id: workspaceId, platform: "line", mode: "live", external_id: lineUser(), name: "小安咖啡", username: "123abcde" })
    .select("*")
    .single();
  if (error) throw error;
  await admin.from("channel_secrets").insert({ channel_id: data.id, ...packCredentials(credentials) });
  return { ...data, ...credentials };
}

type Event = Record<string, unknown>;
const event = (userId: string, rest: Event): Event => ({ mode: "active", timestamp: Date.now(), source: { type: "user", userId }, webhookEventId: hex(13), deliveryContext: { isRedelivery: false }, replyToken: hex(16), ...rest });
export const lineText = (userId: string, text: string, rest: Event = {}) => event(userId, { type: "message", message: { id: hex(9), type: "text", text }, ...rest });
export const lineFollow = (userId: string, friend = true, rest: Event = {}) => event(userId, { type: friend ? "follow" : "unfollow", ...rest });

/** LINE 送來的要求 */
export function lineRequestTo(channel: { external_id: string; secret: string }, events: Event[], secret = channel.secret) {
  const raw = JSON.stringify({ destination: channel.external_id, events });
  return new Request("https://liaoshu.test/api/webhooks/line", { method: "POST", body: raw, headers: { "x-line-signature": signLinePayload(raw, secret) } });
}
