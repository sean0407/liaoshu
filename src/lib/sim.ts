import { randomUUID } from "node:crypto";
import { linePostbackData, parseLineWebhook } from "./line/webhook";
import { parseWebhook, type InboundEvent } from "./meta/webhook";
import { parseThreadsWebhook } from "./threads/webhook";

// 模擬器：產生和平台一模一樣格式的 Webhook 內容。
// 模擬事件會走和真實 Webhook 完全相同的解析與處理流程，差別只在最後不會真的送出去。

export type SimChannel = { platform: string; external_id: string };
export type SimUser = { id: string; username?: string | null; name?: string | null };

/** 依平台解析模擬出來的內容 */
export const parseSimulated = (channel: SimChannel, body: unknown): InboundEvent[] => 
  channel.platform === "line" ? parseLineWebhook(body) : channel.platform === "threads" ? parseThreadsWebhook(body) : parseWebhook(body);

function lineEnvelope(channel: SimChannel, user: SimUser, event: Record<string, unknown>) {
  return {
    destination: channel.external_id,
    events: [{ mode: "active", timestamp: Date.now(), source: { type: "user", userId: user.id }, webhookEventId: `sime_${randomUUID()}`, ...event }],
  };
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

export function simulateComment(
  channel: SimChannel,
  user: SimUser,
  input: { postId: string; text: string; commentId?: string },
): Record<string, unknown> {
  const commentId = input.commentId ?? `simc_${randomUUID()}`;
  if (channel.platform === "threads") {
    // Threads 的事件只有帳號名稱，沒有編號
    const root = { id: input.postId, owner_id: channel.external_id };
    return { topic: "moderate", target_id: input.postId, values: { field: "replies", value: { id: commentId, username: user.id, text: input.text, replied_to: { id: input.postId }, root_post: root, timestamp: new Date().toISOString() } } };
  }
  if (channel.platform === "instagram") {
    return {
      object: "instagram",
      entry: [
        {
          id: channel.external_id,
          time: nowSeconds(),
          changes: [
            {
              field: "comments",
              value: {
                from: { id: user.id, username: user.username ?? user.id },
                media: { id: input.postId, media_product_type: "FEED" },
                id: commentId,
                text: input.text,
              },
            },
          ],
        },
      ],
    };
  }
  return {
    object: "page",
    entry: [
      {
        id: channel.external_id,
        time: nowSeconds(),
        changes: [
          {
            field: "feed",
            value: {
              item: "comment",
              verb: "add",
              comment_id: commentId,
              post_id: input.postId,
              parent_id: input.postId,
              from: { id: user.id, name: user.name ?? user.username ?? user.id },
              message: input.text,
              created_time: nowSeconds(),
            },
          },
        ],
      },
    ],
  };
}

function messagingEnvelope(channel: SimChannel, user: SimUser, body: Record<string, unknown>) {
  return {
    object: channel.platform === "instagram" ? "instagram" : "page",
    entry: [
      {
        id: channel.external_id,
        time: Date.now(),
        messaging: [{ sender: { id: user.id }, recipient: { id: channel.external_id }, timestamp: Date.now(), ...body }],
      },
    ],
  };
}

export function simulateMessage(
  channel: SimChannel,
  user: SimUser,
  input: { text: string; quickReplyPayload?: string },
): Record<string, unknown> {
  if (channel.platform === "line") {
    // LINE 的快速回覆和按鈕一樣，回來的都是 postback
    return input.quickReplyPayload
      ? lineEnvelope(channel, user, { type: "postback", postback: { data: linePostbackData(input.quickReplyPayload, input.text) } })
      : lineEnvelope(channel, user, { type: "message", message: { id: `simm_${randomUUID()}`, type: "text", text: input.text } });
  }
  return messagingEnvelope(channel, user, {
    message: {
      mid: `simm_${randomUUID()}`,
      text: input.text,
      ...(input.quickReplyPayload ? { quick_reply: { payload: input.quickReplyPayload } } : {}),
    },
  });
}

export function simulatePostback(
  channel: SimChannel,
  user: SimUser,
  input: { title: string; payload: string },
): Record<string, unknown> {
  if (channel.platform === "line") return lineEnvelope(channel, user, { type: "postback", postback: { data: linePostbackData(input.payload, input.title) } });
  return messagingEnvelope(channel, user, {
    postback: { mid: `simp_${randomUUID()}`, title: input.title, payload: input.payload },
  });
}
