import type { OutMessage } from "../flow/runner";
import type { MetaPlatform } from "../platforms";

// 把流程產生的訊息轉成 Meta Send API 的 message 物件。純函式，方便測試。
//
// Facebook：有按鈕時用按鈕範本（button template）。
// Instagram：文件上有的是文字、快速回覆與一般型範本（generic template，標題最多 80 字）。
//   - 文字不超過 80 字且有按鈕 → 一般型範本，按鈕原樣呈現。
//   - 其他情況 → 純文字，網址按鈕改成附在文字後面，選項按鈕改成快速回覆。
// plain = true 時一律降級成純文字（平台拒收較豐富的格式時的備援）。

const IG_TEXT_BYTES = 1000;
const FB_TEXT_CHARS = 2000;
const FB_BUTTON_TEXT_CHARS = 640;
const IG_GENERIC_TITLE_CHARS = 80;
const TITLE_CHARS = 20;

export type MetaMessage = Record<string, unknown>;

function truncateBytes(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  let out = "";
  let bytes = 0;
  for (const ch of text) {
    const size = Buffer.byteLength(ch, "utf8");
    if (bytes + size > maxBytes - 3) break;
    out += ch;
    bytes += size;
  }
  return `${out}…`;
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function quickReplies(items: { title: string; payload: string }[]) {
  return items.slice(0, 13).map((q) => ({
    content_type: "text",
    title: clip(q.title, TITLE_CHARS),
    payload: q.payload,
  }));
}

/** 太長時只截短前面的文字，後面的網址與選項一定留著：網址被切掉的話整則私訊就沒用了。 */
function fit(platform: MetaPlatform, text: string, tail: string): string {
  return platform === "instagram"
    ? truncateBytes(truncateBytes(text, Math.max(0, IG_TEXT_BYTES - Buffer.byteLength(tail, "utf8"))) + tail, IG_TEXT_BYTES)
    : clip(text, Math.max(1, FB_TEXT_CHARS - tail.length)) + tail;
}

/** 所有平台都能顯示的純文字版本：網址附在後面，選項用文字列出 */
function plainTail(msg: OutMessage): string {
  const lines = [""];
  const urls = msg.buttons.filter((b) => b.type === "url");
  if (urls.length > 0) {
    lines.push("");
    for (const b of urls) if (b.type === "url") lines.push(`${b.title}：${b.url}`);
  }
  const choices = [
    ...msg.buttons.filter((b) => b.type === "postback").map((b) => b.title),
    ...msg.quickReplies.map((q) => q.title),
  ];
  if (choices.length > 0) {
    lines.push("", `請回覆：${choices.map((c) => `「${c}」`).join("、")}`);
  }
  return lines.length > 1 ? lines.join("\n") : "";
}

export const toPlainText = (msg: OutMessage): string => msg.text + plainTail(msg);

export function renderMessage(platform: MetaPlatform, msg: OutMessage, plain = false): MetaMessage {
  if (plain) return { text: fit(platform, msg.text, plainTail(msg)) };

  const buttons = msg.buttons.slice(0, 3).map((b) =>
    b.type === "url"
      ? { type: "web_url", url: b.url, title: clip(b.title, TITLE_CHARS) }
      : { type: "postback", title: clip(b.title, TITLE_CHARS), payload: b.payload },
  );
  const replies = quickReplies(msg.quickReplies);

  if (platform === "facebook") {
    if (buttons.length > 0) {
      return {
        attachment: {
          type: "template",
          payload: { template_type: "button", text: clip(msg.text, FB_BUTTON_TEXT_CHARS), buttons },
        },
        ...(replies.length > 0 ? { quick_replies: replies } : {}),
      };
    }
    return { text: clip(msg.text, FB_TEXT_CHARS), ...(replies.length > 0 ? { quick_replies: replies } : {}) };
  }

  // Instagram
  if (buttons.length > 0 && msg.text.length <= IG_GENERIC_TITLE_CHARS) {
    return {
      attachment: {
        type: "template",
        payload: { template_type: "generic", elements: [{ title: msg.text, buttons }] },
      },
      ...(replies.length > 0 ? { quick_replies: replies } : {}),
    };
  }

  const urlLines = msg.buttons.flatMap((b) => (b.type === "url" ? [`${b.title}：${b.url}`] : []));
  const asReplies = quickReplies([
    ...msg.buttons.flatMap((b) => (b.type === "postback" ? [{ title: b.title, payload: b.payload }] : [])),
    ...msg.quickReplies,
  ]);
  return {
    text: fit(platform, msg.text, urlLines.length > 0 ? `\n\n${urlLines.join("\n")}` : ""),
    ...(asReplies.length > 0 ? { quick_replies: asReplies } : {}),
  };
}

/** 訊息是否用到純文字以外的格式（決定失敗時要不要用純文字再試一次） */
export function isRich(msg: OutMessage): boolean {
  return msg.buttons.length > 0 || msg.quickReplies.length > 0;
}
