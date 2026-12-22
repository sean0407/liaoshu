import "server-only";
import { workerEnv } from "../cloudflare";
import nodemailer from "nodemailer";
import { countSubrequest } from "../subrequests";
import { mailAddress } from "./address";

// 寄信的唯一出口。
// 正式環境一定要有 MAIL_FROM。填了 SMTP_URL 就用那個 SMTP 服務，沒填就用 Cloudflare 的寄信功能（要部署在 Workers 上）。
// 開發環境沒有設定時寄到本機的 Mailpit，信不會真的寄出去。

export type Email = {
  to: string;
  /** 顯示的寄件人名稱 */
  fromName: string;
  subject: string;
  html: string;
  text: string;
};

export type SendEmail = (email: Email) => Promise<void>;

const LOCAL_MAILPIT = "http://127.0.0.1:55624";
const SEND_TIMEOUT_MS = 10_000;

/** 寄信失敗。訊息只放代碼，不放伺服器的原始回應，裡面可能有收件人或帳號。 */
export class MailError extends Error {
  /** 收件地址被拒絕：不是我們的服務故障，重試也沒用 */
  readonly rejected: boolean;
  constructor(message: string, rejected = false) {
    super(message);
    this.rejected = rejected;
  }
}

type Smtp = { host: string; port: number; secure: boolean; auth?: { user: string; pass: string }; from: string };
/** wrangler.jsonc 的 send_email，格式見 developers.cloudflare.com/email-service/api/send-emails/workers-api */
type EmailBinding = { send(message: { to: string; from: { email: string; name: string }; subject: string; html: string; text: string }): Promise<unknown> };
type Route = { kind: "cloudflare"; binding: EmailBinding; from: string } | { kind: "smtp"; smtp: Smtp } | { kind: "mailpit"; url: string };

function readSmtp(value: string, from: string): Smtp | null {
  try {
    const { protocol, hostname, port, username, password } = new URL(value);
    const secure = protocol === "smtps:";
    const sender = mailAddress(from);
    if (!hostname || !(secure || protocol === "smtp:") || !sender) return null;
    return {
      host: hostname,
      port: Number(port) || (secure ? 465 : 587),
      secure,
      auth: username ? { user: decodeURIComponent(username), pass: decodeURIComponent(password) } : undefined,
      from: sender,
    };
  } catch {
    return null;
  }
}

const cloudflareEmail = (): EmailBinding | null => workerEnv<{ EMAIL?: EmailBinding }>()?.EMAIL ?? null;

function mailRoute(): Route | null {
  const { SMTP_URL: smtp, MAIL_FROM: from, MAILPIT_URL: mailpit, NODE_ENV } = process.env;
  // 只填一半或格式不對時不改寄到別的地方，免得以為信寄出去了。
  if (smtp) {
    const settings = from ? readSmtp(smtp, from) : null;
    return settings && { kind: "smtp", smtp: settings };
  }
  if (from) {
    const [sender, binding] = [mailAddress(from), cloudflareEmail()];
    return sender && binding ? { kind: "cloudflare", binding, from: sender } : null;
  }
  // Mailpit 只給開發用；正式環境就算殘留這個設定也不能把粉絲的信箱送過去。
  return NODE_ENV === "production" ? null : { kind: "mailpit", url: mailpit || LOCAL_MAILPIT };
}

/** 能不能寄信。不能寄時活動不能上線，免得粉絲填完卻收不到驗證信。 */
export const mailReady = () => mailRoute() !== null;

/** 標題與寄件人名稱不能有換行 */
const oneLine = (value: string) => value.replace(/[\r\n\t]+/g, " ").trim();

const isLoopback = (host: string) => ["127.0.0.1", "localhost", "::1", "[::1]"].includes(host);

/** 代表收件地址本身有問題的回應碼 */
const BAD_RECIPIENT = [501, 550, 551, 553];

function smtpError(err: unknown): MailError {
  const { code, command, responseCode, response } = (err ?? {}) as Partial<Record<"code" | "command" | "responseCode" | "response", unknown>>;
  const parts = [code, command, responseCode].filter((v) => typeof v === "number" || (typeof v === "string" && /^[A-Z_ ]{1,30}$/.test(v)));
  // 只有收件人那一步說「沒有這個地址」才算粉絲填錯。
  // 信件內容被擋、要求登入、不准轉寄、政策或黑名單（5.7.x）都是我們這邊的問題。
  const policy = /^\d{3}[ -]5\.7\./.test(String(response));
  const rejected = command === "RCPT TO" && BAD_RECIPIENT.includes(Number(responseCode)) && !policy;
  return new MailError(`SMTP ${parts.join(" ") || "錯誤"}`, rejected);
}

async function sendSmtp({ from, ...connection }: Smtp, email: Email) {
  const transport = nodemailer.createTransport({
    ...connection,
    // 對外連線一定要加密，伺服器不支援就不寄。
    requireTLS: !connection.secure && !isLoopback(connection.host),
    connectionTimeout: SEND_TIMEOUT_MS,
    greetingTimeout: SEND_TIMEOUT_MS,
    socketTimeout: SEND_TIMEOUT_MS,
  });
  try {
    await transport.sendMail({
      from: { name: oneLine(email.fromName), address: from },
      to: { name: "", address: email.to },
      subject: oneLine(email.subject),
      html: email.html,
      text: email.text,
    });
  } catch (err) {
    throw smtpError(err);
  } finally {
    transport.close();
  }
}

/**
 * 收件地址本身有問題的錯誤代碼。E_DELIVERY_FAILED 分不出是地址不存在還是對方暫時故障，當成地址問題，
 * 這樣拿假信箱一直試的人次數照扣。E_RECIPIENT_PLAN_RESTRICTED 是帳號方案的限制，算我們的問題。
 */
const BAD_RECIPIENT_CODES = ["E_RECIPIENT_SUPPRESSED", "E_VALIDATION_ERROR", "E_DELIVERY_FAILED"];

async function sendCloudflare(binding: EmailBinding, from: string, email: Email) {
  try {
    await binding.send({ to: email.to, from: { email: from, name: oneLine(email.fromName) || from }, subject: oneLine(email.subject), html: email.html, text: email.text });
  } catch (err) {
    const code = String((err as { code?: unknown } | null)?.code ?? "");
    throw new MailError(`Cloudflare ${/^E_[A-Z_]{1,60}$/.test(code) ? code : "寄信錯誤"}`, BAD_RECIPIENT_CODES.includes(code));
  }
}

async function sendMailpit(url: string, email: Email) {
  const response = await fetch(`${url}/api/v1/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      From: { Email: "hello@liaoshu.local", Name: oneLine(email.fromName) },
      To: [{ Email: email.to }],
      Subject: oneLine(email.subject),
      HTML: email.html,
      Text: email.text,
    }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  if (!response.ok) throw new MailError(`Mailpit HTTP ${response.status}`);
}

export const sendEmail: SendEmail = async (email) => {
  const route = mailRoute();
  if (!route) throw new MailError("寄信服務尚未設定（MAIL_FROM 與寄信方式，格式見 .env.example）");
  countSubrequest();
  if (route.kind === "smtp") return sendSmtp(route.smtp, email);
  if (route.kind === "cloudflare") return sendCloudflare(route.binding, route.from, email);
  return sendMailpit(route.url, email);
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
}
