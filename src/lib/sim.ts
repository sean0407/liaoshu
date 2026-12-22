import { randomUUID } from "node:crypto";

// 模擬器：產生和 Meta 一模一樣格式的 Webhook 內容。
// 模擬事件會走和真實 Webhook 完全相同的解析與處理流程，差別只在最後不打 Meta API。

export type SimChannel = { platform: string; external_id: string };
export type SimUser = { id: string; username?: string | null; name?: string | null };

const nowSeconds = () => Math.floor(Date.now() / 1000);

export function simulateComment(
  channel: SimChannel,
  user: SimUser,
  input: { postId: string; text: string; commentId?: string },
): Record<string, unknown> {
  const commentId = input.commentId ?? `simc_${randomUUID()}`;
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
  return messagingEnvelope(channel, user, {
    postback: { mid: `simp_${randomUUID()}`, title: input.title, payload: input.payload },
  });
}
