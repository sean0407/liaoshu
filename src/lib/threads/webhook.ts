import type { CommentEvent } from "../meta/webhook";

// Threads Webhook：粉絲回覆貼文的事件。格式和 Instagram、Facebook 不同，沒有 entry。
// 事件裡沒有粉絲的編號，只有帳號名稱，所以用帳號名稱認人。

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : typeof v === "number" ? String(v) : null);

/** 只接受 Threads 自己的網址：這個連結會出現在商家的收件匣裡 */
function permalink(value: unknown): string | null {
  const url = typeof value === "string" && URL.canParse(value) ? new URL(value) : null;
  return url?.protocol === "https:" && /^(www\.)?threads\.(com|net)$/.test(url.hostname) ? url.href : null;
}

export function parseThreadsWebhook(body: unknown): CommentEvent[] {
  if (!isObject(body)) return [];
  return [body.values].flat().flatMap((item): CommentEvent[] => {
    if (!isObject(item) || item.field !== "replies" || !isObject(item.value)) return [];
    const { value } = item;
    const root = isObject(value.root_post) ? value.root_post : {};
    const parent = isObject(value.replied_to) ? str(value.replied_to.id) : null;
    const [commentId, owner, username, postId] = [str(value.id), str(root.owner_id), str(value.username)?.toLowerCase(), str(root.id)];
    if (!commentId || !owner || !username) return [];
    // 自己在 Threads 上的回覆不處理
    if (username === str(root.username)?.toLowerCase()) return [];
    const sentAt = Date.parse(str(value.timestamp) ?? "");
    return [
      {
        kind: "comment",
        platform: "threads",
        channelExternalId: owner,
        commentId,
        parentCommentId: parent && parent !== postId ? parent : null,
        postId,
        text: str(value.text) ?? "",
        fromId: username,
        fromUsername: username,
        fromName: null,
        isLive: false,
        permalink: permalink(value.permalink),
        timestamp: Number.isNaN(sentAt) ? Date.now() : sentAt,
      },
    ];
  });
}
