import { createHmac, timingSafeEqual } from "node:crypto";
import type { MetaPlatform, OAuthPlatform, Platform } from "../platforms";

// Meta Webhook：簽章驗證與事件解析。
// 依 Meta 官方文件（Graph API v27.0）實作。Instagram 留言事件有兩種外型
// （Instagram Login：欄位直接在 entry 上；Facebook Login：包在 entry.changes[] 裡），兩種都接受。

export type CommentEvent = {
  kind: "comment";
  platform: OAuthPlatform;
  channelExternalId: string;
  commentId: string;
  /** 回覆別人留言時才有 */
  parentCommentId: string | null;
  postId: string | null;
  text: string;
  fromId: string;
  fromUsername: string | null;
  fromName: string | null;
  isLive: boolean;
  /** Threads 才有：這則回覆的網址 */
  permalink?: string | null;
  timestamp: number;
};

export type MessageEvent = {
  kind: "message";
  platform: Platform;
  channelExternalId: string;
  mid: string;
  fromId: string;
  text: string;
  quickReplyPayload: string | null;
  hasAttachments: boolean;
  /** 不是文字時，在對話紀錄裡顯示的字，例如［貼圖］ */
  attachment?: string;
  /** LINE：一分鐘內可以用它免費回覆一次 */
  replyToken?: string | null;
  timestamp: number;
};

export type PostbackEvent = {
  kind: "postback";
  platform: Platform;
  channelExternalId: string;
  mid: string;
  fromId: string;
  title: string;
  payload: string;
  replyToken?: string | null;
  timestamp: number;
};

/** LINE：加好友或封鎖 */
export type FollowEvent = {
  kind: "follow";
  platform: "line";
  channelExternalId: string;
  mid: string;
  fromId: string;
  friend: boolean;
  timestamp: number;
};

export type InboundEvent = CommentEvent | MessageEvent | PostbackEvent | FollowEvent;

/**
 * 驗證 X-Hub-Signature-256。必須用「收到的原始內容」計算，
 * 不能先 JSON.parse 再序列化（Meta 簽的是跳脫過 Unicode 的原始位元組）。
 */
export function verifySignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header || !appSecret) return false;
  const [algo, received] = header.split("=");
  if (algo !== "sha256" || !received || !/^[0-9a-f]{64}$/i.test(received)) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  const actual = Buffer.from(received, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** 給模擬器與測試用：產生與 Meta 相同格式的簽章 */
export function signPayload(rawBody: string, appSecret: string): string {
  return `sha256=${createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex")}`;
}

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : typeof v === "number" ? String(v) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function parseInstagramComment(accountId: string, field: string, value: Json, time: number): CommentEvent | null {
  const from = isObject(value.from) ? value.from : {};
  const media = isObject(value.media) ? value.media : {};
  const commentId = str(value.id) ?? str(value.comment_id);
  const fromId = str(from.id);
  if (!commentId || !fromId) return null;
  return {
    kind: "comment",
    platform: "instagram",
    channelExternalId: accountId,
    commentId,
    parentCommentId: str(value.parent_id),
    postId: str(media.id),
    text: str(value.text) ?? "",
    fromId,
    fromUsername: str(from.username),
    fromName: null,
    isLive: field === "live_comments",
    timestamp: time,
  };
}

function parseFacebookComment(pageId: string, value: Json, time: number): CommentEvent | null {
  if (value.item !== "comment" || value.verb !== "add") return null;
  const from = isObject(value.from) ? value.from : {};
  const commentId = str(value.comment_id);
  const fromId = str(from.id);
  const postId = str(value.post_id);
  if (!commentId || !fromId) return null;
  const parentId = str(value.parent_id);
  return {
    kind: "comment",
    platform: "facebook",
    channelExternalId: pageId,
    commentId,
    // 第一層留言的 parent_id 就是貼文 ID；回覆別人留言時才是另一則留言的 ID。
    parentCommentId: parentId && parentId !== postId ? parentId : null,
    postId,
    text: str(value.message) ?? "",
    fromId,
    fromUsername: null,
    fromName: str(from.name),
    isLive: false,
    timestamp: time,
  };
}

function parseMessaging(platform: MetaPlatform, accountId: string, item: Json): InboundEvent | null {
  const sender = isObject(item.sender) ? str(item.sender.id) : null;
  const timestamp = typeof item.timestamp === "number" ? item.timestamp : Date.now();
  if (!sender) return null;

  if (isObject(item.postback)) {
    const payload = str(item.postback.payload);
    if (!payload) return null;
    return {
      kind: "postback",
      platform,
      channelExternalId: accountId,
      mid: str(item.postback.mid) ?? `${sender}:${timestamp}`,
      fromId: sender,
      title: str(item.postback.title) ?? "",
      payload,
      timestamp,
    };
  }

  if (isObject(item.message)) {
    const message = item.message;
    // 自己送出的訊息回音、已刪除與不支援的訊息都不處理。
    if (message.is_echo === true || message.is_deleted === true || message.is_unsupported === true) return null;
    const mid = str(message.mid);
    if (!mid) return null;
    const quickReply = isObject(message.quick_reply) ? str(message.quick_reply.payload) : null;
    return {
      kind: "message",
      platform,
      channelExternalId: accountId,
      mid,
      fromId: sender,
      text: str(message.text) ?? "",
      quickReplyPayload: quickReply,
      hasAttachments: arr(message.attachments).length > 0,
      timestamp,
    };
  }
  return null;
}

/** 把 Meta 送來的 Webhook 內容攤平成一筆一筆的事件。看不懂的內容直接略過。 */
export function parseWebhook(body: unknown): InboundEvent[] {
  if (!isObject(body)) return [];
  const platform: MetaPlatform | null = body.object === "instagram" ? "instagram" : body.object === "page" ? "facebook" : null;
  if (!platform) return [];

  const events: InboundEvent[] = [];
  for (const rawEntry of arr(body.entry)) {
    if (!isObject(rawEntry)) continue;
    const accountId = str(rawEntry.id);
    if (!accountId) continue;
    const entryTime = typeof rawEntry.time === "number" ? rawEntry.time : Date.now();
    // Instagram 的 time 是秒，Messenger 的是毫秒；統一成毫秒。
    const time = entryTime < 1e12 ? entryTime * 1000 : entryTime;

    const changes: Json[] = arr(rawEntry.changes).filter(isObject);
    if (typeof rawEntry.field === "string" && isObject(rawEntry.value)) {
      changes.push({ field: rawEntry.field, value: rawEntry.value });
    }
    for (const change of changes) {
      const field = str(change.field);
      const value = isObject(change.value) ? change.value : null;
      if (!field || !value) continue;
      let event: CommentEvent | null = null;
      if (platform === "instagram" && (field === "comments" || field === "live_comments")) {
        event = parseInstagramComment(accountId, field, value, time);
      } else if (platform === "facebook" && field === "feed") {
        event = parseFacebookComment(accountId, value, time);
      }
      if (event) events.push(event);
    }

    for (const item of arr(rawEntry.messaging)) {
      if (!isObject(item)) continue;
      const event = parseMessaging(platform, accountId, item);
      if (event) events.push(event);
    }
  }
  // 帳號自己發的留言與訊息（包含系統自動送出的公開回覆）一律不處理，避免自己回自己。
  return events.filter((e) => e.fromId !== e.channelExternalId);
}

/** 同一事件被 Meta 重送時用來去重的鍵 */
export function dedupeKey(event: InboundEvent): string {
  // LINE 的密鑰在客戶手上，代號要帶帳號：有人自己造事件也只會影響自己的帳號。
  if (event.platform === "line") return `line:${event.channelExternalId}:${event.kind}:${event.mid}`;
  switch (event.kind) {
    case "comment":
      return `${event.platform}:c:${event.commentId}`;
    case "message":
      return `${event.platform}:m:${event.mid}`;
    default:
      return `${event.platform}:p:${event.mid}`;
  }
}
