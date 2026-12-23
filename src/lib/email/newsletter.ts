import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { fanText } from "@/i18n/fan";
import { BRAND } from "../brand";
import type { BroadcastButton } from "../broadcast/types";
import { appUrl } from "../app-url";
import { escapeHtml, type Email } from "./send";

// 電子報的內容與退訂連結。退訂連結不會過期，也不用登入：連結裡是聯絡方式的編號加上簽章，猜不出別人的。

function sign(hex: string): string {
  const key = process.env.TOKEN_ENCRYPTION_KEY;
  if (!key) throw new Error("沒有設定 TOKEN_ENCRYPTION_KEY");
  return createHmac("sha256", `unsubscribe:${key}`).update(hex).digest("base64url").slice(0, 22);
}

export function unsubscribeToken(pointId: string): string {
  const hex = pointId.replaceAll("-", "");
  return `${hex}${sign(hex)}`;
}

/** 連結不對就回傳 null */
export function readUnsubscribeToken(token: string): string | null {
  const match = /^([0-9a-f]{32})([A-Za-z0-9_-]{22})$/.exec(token);
  if (!match || !timingSafeEqual(Buffer.from(sign(match[1])), Buffer.from(match[2]))) return null;
  return match[1].replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

export type Newsletter = { organizer: string; subject: string; body: string; button: BroadcastButton | null; replyTo: string | null; address: string };

const LINK = 'style="color:#1f7a4d;"';
const paragraphs = (body: string) =>
  body
    .trim()
    .split(/\n{2,}/)
    .map((part) => {
      const html = escapeHtml(part)
        .replace(/https?:\/\/[^\s<>"'，。、！？；：」』）]+/g, (url) => `<a href="${url}" ${LINK}>${url}</a>`)
        .replaceAll("\n", "<br>");
      return `<p style="margin:0 0 18px;line-height:1.8;overflow-wrap:anywhere;">${html}</p>`;
    })
    .join("\n");

/** 每個人的信只有退訂連結不同，所以先做好一份，再換掉連結。 */
export function newsletterFor(news: Newsletter): (to: string, pointId: string) => Email {
  const { mail, mine } = fanText("zh-TW");
  const text = mail.newsletter;
  const slot = "%UNSUBSCRIBE%";
  const footer = [text.why(news.organizer), `${news.organizer}　${news.address}`, text.via(BRAND.name)];
  // 商家寫的內容裡就算有一樣的字也不會被換掉
  const clean = (value: string) => value.replaceAll(slot, "");
  const html = `<!doctype html>
<html lang="zh-Hant">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
  <body style="margin:0;padding:24px 16px;background:#f3f7ee;font-family:-apple-system,'PingFang TC','Noto Sans TC',sans-serif;color:#1c2b21;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;padding:28px 24px;font-size:16px;">
      ${clean(paragraphs(news.body))}
      ${news.button ? `<p style="margin:6px 0 0;"><a href="${escapeHtml(clean(news.button.url))}" style="display:inline-block;background:#1f7a4d;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600;">${escapeHtml(clean(news.button.title))}</a></p>` : ""}
    </div>
    <div style="max-width:560px;margin:18px auto 0;padding:0 24px;font-size:13px;line-height:1.7;color:#55655a;overflow-wrap:anywhere;">
      ${footer.map((line) => `<p style="margin:0 0 4px;">${escapeHtml(clean(line))}</p>`).join("\n      ")}
      <p style="margin:0;"><a href="${slot}" style="color:#55655a;">${text.unsubscribe}</a>　<a href="${appUrl()}/me" style="color:#55655a;">${mine.link}</a></p>
    </div>
  </body>
</html>`;
  const plain = clean([news.body.trim(), ...(news.button ? [`${news.button.title}：${news.button.url}`] : []), "—", footer.join("\n")].join("\n\n"));
  return (to, pointId) => {
    const token = unsubscribeToken(pointId);
    const link = `${appUrl()}/u/${token}`;
    return {
      to,
      fromName: mail.from(news.organizer, BRAND.name),
      subject: news.subject,
      replyTo: news.replyTo ?? undefined,
      html: html.replace(`href="${slot}"`, `href="${link}"`),
      text: `${plain}\n${text.unsubscribe}：${link}\n${mine.link}：${appUrl()}/me\n`,
      // 信箱軟體上方的「取消訂閱」會直接送到這個網址
      headers: { "List-Unsubscribe": `<${appUrl()}/api/unsubscribe?t=${token}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    };
  };
}
