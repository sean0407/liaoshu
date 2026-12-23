// 對話串的顯示資料：把 messages 資料表的一列轉成畫面要用的格式。前後端共用。

export type ThreadButton = { type: string; title: string; url?: string; payload?: string };
export type ThreadQuickReply = { title: string; payload: string };

export type ThreadMessage = {
  id: string;
  direction: string;
  /** comment｜public_reply｜private_reply｜dm｜postback */
  kind: string;
  body: string;
  /** user｜campaign｜flow｜ai｜agent｜system */
  source: string;
  /** AI 擬的、真人確認過才送出 */
  approved: boolean;
  /** received｜held｜queued｜sending｜sent｜simulated｜failed */
  status: string;
  error: string | null;
  buttons: ThreadButton[];
  quickReplies: ThreadQuickReply[];
  postId: string | null;
  /** Threads 上那則回覆的網址 */
  permalink: string | null;
  createdAt: string;
};

export type MessageRow = {
  id: string;
  direction: string;
  kind: string;
  body: string;
  source: string;
  status: string;
  error: string | null;
  payload: unknown;
  created_at: string;
};

/** 查詢 messages 時要選的欄位 */
export const MESSAGE_COLUMNS = "id, direction, kind, body, source, status, error, payload, created_at";

export function toThreadMessage(row: MessageRow): ThreadMessage {
  const payload =
    typeof row.payload === "object" && row.payload !== null && !Array.isArray(row.payload)
      ? (row.payload as Record<string, unknown>)
      : {};
  return {
    id: row.id,
    direction: row.direction,
    kind: row.kind,
    body: row.body,
    source: row.source,
    approved: payload.approved === true,
    status: row.status,
    error: row.error,
    buttons: Array.isArray(payload.buttons) ? (payload.buttons as ThreadButton[]) : [],
    quickReplies: Array.isArray(payload.quick_replies) ? (payload.quick_replies as ThreadQuickReply[]) : [],
    postId: typeof payload.post_id === "string" ? payload.post_id : null,
    permalink: typeof payload.permalink === "string" ? payload.permalink : null,
    createdAt: row.created_at,
  };
}

const SOURCE_LABEL: Record<string, string> = {
  campaign: "自動留言回覆",
  flow: "自動私訊流程",
  ai: "AI 自動回覆",
  agent: "真人回覆",
  system: "自動通知",
  broadcast: "發消息",
};

/** 每則送出的訊息是 AI、自動流程還是真人 */
export const sourceLabel = (message: Pick<ThreadMessage, "source" | "approved">): string | undefined =>
  message.source === "ai" && message.approved ? "AI 擬稿，真人確認" : SOURCE_LABEL[message.source];
