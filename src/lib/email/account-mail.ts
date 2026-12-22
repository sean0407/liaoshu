import "server-only";
import { BRAND } from "../brand";
import { escapeHtml, type Email } from "./send";

// 帳號相關的信：驗證信箱、重設密碼、已經有帳號。

export type AccountMail = { kind: "email" | "recovery" | "exists"; link: string };

const TEXT = {
  email: {
    subject: "請驗證你的 Email",
    body: (email: string) => `謝謝你註冊${BRAND.name}。請確認 ${email} 是你的信箱，完成後就能開始使用。`,
    button: "驗證 Email",
    footer: "連結 24 小時內有效，只能使用一次。如果不是你註冊的，可以忽略這封信。",
  },
  recovery: {
    subject: "重設你的密碼",
    body: (email: string) => `我們收到 ${email} 重設密碼的申請。請點下面的按鈕設定新密碼。`,
    button: "設定新密碼",
    footer: "連結 1 小時內有效，只能使用一次。如果不是你申請的，可以忽略這封信，你的密碼不會改變。",
  },
  exists: {
    subject: `你已經有${BRAND.name}帳號了`,
    body: (email: string) => `有人用 ${email} 註冊，不過這個信箱已經有帳號了。你可以直接登入；忘記密碼的話，在登入頁按「忘記密碼？」。`,
    button: "前往登入",
    footer: "如果不是你操作的，可以忽略這封信，你的帳號沒有任何改變。",
  },
} as const;

export function accountMail(to: string, { kind, link }: AccountMail): Email {
  const { subject, body, button, footer } = TEXT[kind];
  return {
    to,
    fromName: BRAND.name,
    subject,
    html: `<!doctype html>
<html lang="zh-Hant">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
  <body style="margin:0;padding:24px 16px;background:#f3f7ee;font-family:-apple-system,'PingFang TC','Noto Sans TC',sans-serif;color:#1c2b21;">
    <div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:16px;padding:28px 24px;">
      <p style="font-size:18px;font-weight:600;margin:0 0 16px;">${escapeHtml(BRAND.name)}</p>
      <p style="margin:0 0 22px;line-height:1.7;">${escapeHtml(body(to))}</p>
      <p style="margin:0 0 24px;">
        <a href="${escapeHtml(link)}" style="display:inline-block;background:#1f7a4d;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600;">${button}</a>
      </p>
      <p style="margin:0;font-size:13px;line-height:1.7;color:#55655a;">${footer}</p>
    </div>
  </body>
</html>`,
    text: `${body(to)}\n\n${link}\n\n${footer}\n`,
  };
}
