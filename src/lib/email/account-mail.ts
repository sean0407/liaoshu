import "server-only";
import { BRAND } from "../brand";
import { escapeHtml, type Email } from "./send";

// 帳號相關的信：驗證信箱、重設密碼、已經有帳號、帳號刪除完成、兩步驟驗證開關。

export type AccountMail = { kind: "email" | "recovery" | "exists"; link: string } | { kind: "closed" | "twoStepOn" | "twoStepOff" | "twoStepWrong" };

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
  closed: {
    subject: `你的${BRAND.name}帳號已經刪除`,
    body: (email: string) => `${email} 的帳號、活動、粉絲名單和對話紀錄都刪除了，無法復原。加密的備份最多再保留 14 天，之後自動刪除。`,
    button: "",
    footer: "有連結 LINE 官方帳號的話，請到 LINE 官方帳號後台關掉 Webhook，或改成你要用的工具。之後想再使用，可以用同一個 Email 重新註冊。",
  },
  twoStepOn: {
    subject: "已開啟兩步驟驗證",
    body: (email: string) => `${email} 開啟了兩步驟驗證，其他裝置都已經登出。之後登入除了密碼，還要輸入驗證 App 的 6 位數。`,
    button: "",
    footer: "請把備用碼存在手機以外的地方，手機不見時才進得來。如果不是你操作的，請馬上回信告訴我們。",
  },
  twoStepOff: {
    subject: "已關閉兩步驟驗證",
    body: (email: string) => `${email} 關閉了兩步驟驗證，之後登入只需要密碼。原本的備用碼也都失效了。`,
    button: "",
    footer: "如果不是你操作的，請馬上到登入頁按「忘記密碼？」換一組新密碼。",
  },
  twoStepWrong: {
    subject: "有人知道你的密碼，但驗證碼不對",
    body: (email: string) => `最近一天有人用正確的密碼登入 ${email}，但兩步驟驗證的驗證碼錯了 5 次，沒有登入成功。`,
    button: "",
    footer: "如果是你自己輸入錯，可以忽略這封信。如果不是，代表別人知道你的密碼，請馬上到登入頁按「忘記密碼？」換一組新密碼。",
  },
} as const;

export function accountMail(to: string, mail: AccountMail): Email {
  const { kind } = mail;
  const link = "link" in mail ? mail.link : null;
  const { subject, body, button, footer } = TEXT[kind];
  return {
    to,
    fromName: BRAND.name,
    subject,
    html: `<!doctype html>
<html lang="zh-Hant">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
  <body style="margin:0;padding:24px 16px;background:#f6f4e9;font-family:-apple-system,'PingFang TC','Noto Sans TC',sans-serif;color:#14301f;">
    <div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:16px;padding:28px 24px;">
      <p style="font-size:18px;font-weight:600;margin:0 0 16px;">${escapeHtml(BRAND.name)}</p>
      <p style="margin:0 0 22px;line-height:1.7;">${escapeHtml(body(to))}</p>
${link === null ? "" : `      <p style="margin:0 0 24px;">
        <a href="${escapeHtml(link)}" style="display:inline-block;background:#c9430f;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600;">${button}</a>
      </p>
`}      <p style="margin:0;font-size:13px;line-height:1.7;color:#4a5f51;">${footer}</p>
    </div>
  </body>
</html>`,
    text: [body(to), link, footer].filter(Boolean).join("\n\n") + "\n",
  };
}
