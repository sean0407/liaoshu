import type { OutMessage } from "../flow/runner";
import { linePostbackData } from "./webhook";

// 把訊息轉成 LINE 的格式。純函式，方便測試。
// 有按鈕時用 Flex Message：按鈕範本的文字最多 160 字，電腦版也不顯示。

const TEXT_CHARS = 5000;
const FLEX_TEXT_CHARS = 2000;
const ALT_CHARS = 400;
const LABEL_CHARS = 20;

export type LineMessage = Record<string, unknown>;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const postback = (title: string, payload: string) => ({ type: "postback", label: clip(title, LABEL_CHARS), data: linePostbackData(payload, title), displayText: title });

export function renderLine(msg: OutMessage): LineMessage {
  const quickReply = msg.quickReplies.length > 0 ? { quickReply: { items: msg.quickReplies.slice(0, 13).map((q) => ({ type: "action", action: postback(q.title, q.payload) })) } } : {};
  if (msg.buttons.length === 0) return { type: "text", text: clip(msg.text, TEXT_CHARS), ...quickReply };
  return {
    type: "flex",
    altText: clip(msg.text, ALT_CHARS),
    contents: {
      type: "bubble",
      body: { type: "box", layout: "vertical", contents: [{ type: "text", text: clip(msg.text, FLEX_TEXT_CHARS), wrap: true }] },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        contents: msg.buttons.map((b) => ({
          type: "button",
          style: b.type === "url" ? "primary" : "secondary",
          height: "sm",
          ...(b.type === "url" ? { color: "#1f7a4d" } : {}),
          action: b.type === "url" ? { type: "uri", label: clip(b.title, LABEL_CHARS), uri: new URL(b.url).href } : postback(b.title, b.payload),
        })),
      },
    },
    ...quickReply,
  };
}
