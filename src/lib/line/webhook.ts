import { createHmac, timingSafeEqual } from "node:crypto";
import type { FollowEvent, MessageEvent, PostbackEvent } from "../meta/webhook";

// LINE Webhook：簽章驗證與事件解析。每個官方帳號有自己的 Channel secret，
// 所以要先看是送給哪個帳號（destination），再用那個帳號的密鑰驗證。

export type LineEvent = MessageEvent | PostbackEvent | FollowEvent;

/** x-line-signature 是「收到的原始內容」的 HMAC-SHA256，base64 編碼 */
export function verifyLineSignature(rawBody: string, header: string | null, secret: string): boolean {
  if (!header || !secret) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  const actual = Buffer.from(header, "base64");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** 測試與模擬器用 */
export const signLinePayload = (rawBody: string, secret: string) => createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

const ATTACHMENT: Record<string, string> = { image: "［圖片］", video: "［影片］", audio: "［語音］", file: "［檔案］", location: "［位置］", sticker: "［貼圖］" };

/** 按鈕帶回來的資料：第一行是流程代號，第二行是按鈕上的字（LINE 不會另外告訴我們粉絲點了哪個字） */
export const linePostbackData = (payload: string, title: string) => `${payload}\n${title}`;

export function readDestination(body: unknown): string | null {
  const destination = isObject(body) ? str(body.destination) : null;
  return destination && /^U[0-9a-f]{32}$/.test(destination) ? destination : null;
}

/** 只處理一對一的對話；群組、聊天室和看不懂的內容略過 */
export function parseLineWebhook(body: unknown): LineEvent[] {
  if (!isObject(body) || !Array.isArray(body.events)) return [];
  const channelExternalId = str(body.destination);
  if (!channelExternalId) return [];
  const events: LineEvent[] = [];
  for (const item of body.events) {
    if (!isObject(item) || item.mode === "standby") continue;
    const source = isObject(item.source) ? item.source : {};
    const fromId = source.type === "user" ? str(source.userId) : null;
    const eventId = str(item.webhookEventId);
    if (!fromId || !eventId) continue;
    const base = {
      platform: "line" as const,
      channelExternalId,
      fromId,
      timestamp: typeof item.timestamp === "number" ? item.timestamp : Date.now(),
    };
    const replyToken = str(item.replyToken);
    if (item.type === "message" && isObject(item.message)) {
      const type = str(item.message.type) ?? "";
      const mid = str(item.message.id);
      if (!mid) continue;
      const text = type === "text" ? (str(item.message.text) ?? "") : "";
      events.push({ ...base, kind: "message", mid, text, quickReplyPayload: null, hasAttachments: type !== "text", attachment: ATTACHMENT[type], replyToken });
    } else if (item.type === "postback" && isObject(item.postback)) {
      const [payload, ...title] = (str(item.postback.data) ?? "").split("\n");
      if (payload) events.push({ ...base, kind: "postback", mid: eventId, title: title.join("\n"), payload, replyToken });
    } else if (item.type === "follow" || item.type === "unfollow") {
      events.push({ ...base, kind: "follow", mid: eventId, friend: item.type === "follow" });
    }
  }
  return events;
}
