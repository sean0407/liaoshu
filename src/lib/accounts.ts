import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { pickCode, type Pick3 } from "@/content/starters";
import { t } from "@/i18n/app";
import { appUrl } from "./app-url";
import type { Db } from "./db/client";
import { accountMail, type AccountMail } from "./email/account-mail";
import { mailAdmins } from "./email/admins";
import type { SendEmail } from "./email/send";
import type { Source } from "./source";
import { allow, ipBucket, limitKey, takeAll, type Quota } from "./rate-limit";

// 帳號：註冊、驗證信箱、登入、重設密碼。密碼比對與狀態都在資料庫（db/migrations/*_accounts.sql），
// 這裡負責次數限制、產生亂數憑證與寄信。畫面用的動作在 src/app/actions/auth.ts。
//
// 回傳值不透露某個信箱有沒有註冊過：註冊、重寄與忘記密碼的結果都只有「收到了」或「太頻繁」。

export type AccountDeps = {
  db: Db;
  send: SendEmail;
  /** 訪客的網路位址 */
  ip: string;
};

const MINUTE = 60;
const HOUR = 3600;
const DAY = 86400;

/**
 * 登入，只算失敗的次數。同一個辦公室共用網路，所以來源的上限比信箱高；單一信箱的總上限擋住換很多來源慢慢猜。
 * 每個來源對同一個信箱另有每日上限，單一來源用不完信箱的總額度，也就鎖不住別人。
 */
const LOGIN_IP = { window: 15 * MINUTE, max: 60 };
const LOGIN_EMAIL_IP = { window: 15 * MINUTE, max: 10 };
const LOGIN_EMAIL_IP_DAY = { window: DAY, max: 30 };
const LOGIN_EMAIL = { window: DAY, max: 300 };
/** 寄信。驗證信和重設密碼信分開算，一種被別人用完，另一種還寄得出去；每個來源的上限遠低於信箱的總上限，理由同上。 */
const MAIL_IP = { window: HOUR, max: 20 };
const MAIL_MINUTE = { window: MINUTE, max: 1 };
const MAIL_IP_DAY = { window: DAY, max: 6 };
const MAIL_DAY = { window: DAY, max: 30 };
/** 同一個來源每天能註冊幾次。要遠低於全平台的上限，少數幾個來源才不能讓大家都註冊不了 */
const SIGN_UP_IP = { window: HOUR, max: 10 };
const SIGN_UP_IP_DAY = { window: DAY, max: 20 };
/** 全平台一小時的註冊，換很多來源大量註冊時也擋得住。到上限時通知平台管理員 */
const SIGN_UP_ALL = { window: HOUR, max: 500 };

export const newToken = () => randomBytes(32).toString("base64url");
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

type LinkKind = "email" | "recovery";

/** 驗證碼放在網址 # 後面，不會送到伺服器，也就不會留在主機的請求紀錄裡 */
const linkUrl = (kind: LinkKind, token: string, pick?: Pick3 | null) => `${appUrl()}/auth/confirm#type=${kind}&token=${token}${pick ? `&make=${pickCode(pick)}` : ""}`;

function check(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}：${error.message}`);
}

/** kind 是信的種類，signUp 代表註冊（不是重寄）。可以寄信回傳 ok；來源太頻繁回傳 busy；這個信箱太頻繁回傳 quiet（畫面和成功一樣，但不寄） */
async function mailQuota({ db, ip }: AccountDeps, kind: LinkKind, email: string, isSignUp = false): Promise<"ok" | "busy" | "quiet"> {
  const source = ipBucket(ip);
  const quotas: Quota<"ip" | "email" | "all">[] = [
    { name: "ip", key: limitKey("account-mail-ip", source), limit: MAIL_IP },
    { name: "email", key: limitKey("account-mail-minute", `${kind} ${email}`), limit: MAIL_MINUTE },
    { name: "email", key: limitKey("account-mail-ip-day", `${kind} ${email} ${source}`), limit: MAIL_IP_DAY },
    { name: "email", key: limitKey("account-mail-day", `${kind} ${email}`), limit: MAIL_DAY },
  ];
  if (isSignUp) {
    quotas.push(
      { name: "ip", key: limitKey("sign-up-ip", source), limit: SIGN_UP_IP },
      { name: "ip", key: limitKey("sign-up-ip-day", source), limit: SIGN_UP_IP_DAY },
      { name: "all", key: "sign-up-all", limit: SIGN_UP_ALL },
    );
  }
  const { over } = await takeAll(db, quotas);
  if (over === "all" && (await allow(db, "sign-up-alert", { window: DAY, max: 1 }))) {
    await mailAdmins(db, t.ops.signUpFull(SIGN_UP_ALL.max)).catch((err: unknown) => console.error("[accounts] 註冊爆量的通知沒寄出去：", err instanceof Error ? err.message : err));
  }
  return over === null ? "ok" : over === "email" ? "quiet" : "busy";
}

/** 註冊。browser 是存在這個瀏覽器的亂數，只有在同一個瀏覽器完成驗證，註冊時填的密碼才會生效。source 是從哪一類來源來的，只用來統計。pick 是首頁選好的活動，放在信裡的連結上，換一個瀏覽器打開也接得下去。 */
export async function signUp(input: { email: string; password: string; browser: string; source?: Source; pick?: Pick3 | null }, deps: AccountDeps): Promise<"sent" | "busy"> {
  const quota = await mailQuota(deps, "email", input.email, true);
  if (quota !== "ok") return quota === "busy" ? "busy" : "sent";
  const token = newToken();
  const { data, error } = await deps.db.rpc("account_sign_up", {
    p_email: input.email,
    p_password: input.password,
    p_browser: hashToken(input.browser),
    p_token: hashToken(token),
    p_source: input.source,
  });
  check(error, "無法註冊");
  const mail: AccountMail = data === "exists" ? { kind: "exists", link: `${appUrl()}/login` } : { kind: "email", link: linkUrl("email", token, input.pick) };
  await deps.send(accountMail(input.email, mail));
  return "sent";
}

/** 重寄驗證信（email）或申請重設密碼（recovery） */
export async function requestLink(kind: LinkKind, input: { email: string; browser?: string; pick?: Pick3 | null }, deps: AccountDeps): Promise<"sent" | "busy"> {
  const quota = await mailQuota(deps, kind, input.email);
  if (quota !== "ok") return quota === "busy" ? "busy" : "sent";
  const token = newToken();
  const { data, error } = await deps.db.rpc("account_new_link", {
    p_email: input.email,
    p_kind: kind,
    p_browser: hashToken(input.browser ?? newToken()),
    p_token: hashToken(token),
  });
  check(error, "無法產生信件連結");
  // 有帳號才會寄信，所以寄不出去時也回一樣的結果，免得從成功或失敗看出這個信箱有沒有註冊。
  if (data) {
    await deps.send(accountMail(input.email, { kind, link: linkUrl(kind, token, input.pick) })).catch((err: unknown) => {
      console.error(`[accounts] ${kind} 信沒有寄出：`, err instanceof Error ? err.message : err);
    });
  }
  return "sent";
}

/** second：還要第二步（src/lib/two-step.ts），這時的憑證只能用來輸入驗證碼 */
export type Confirmed = { result: "verified" | "set_password" | "second"; session: string } | { result: "expired" };

/** 使用信件裡的連結。成功時回傳新的登入憑證，由呼叫的人存進 cookie。 */
export async function confirmLink(kind: LinkKind, token: string, browser: string | undefined, db: Db): Promise<Confirmed> {
  if (!TOKEN.test(token)) return { result: "expired" };
  const session = newToken();
  const { data, error } = await db.rpc("account_confirm", {
    p_kind: kind,
    p_token: hashToken(token),
    p_browser: hashToken(browser ?? newToken()),
    p_session: hashToken(session),
  });
  check(error, "無法使用信件連結");
  return data === "verified" || data === "set_password" || data === "second" ? { result: data, session } : { result: "expired" };
}

export type SignedIn = { result: "ok" | "second"; session: string } | { result: "bad" | "busy" };

export async function signIn(input: { email: string; password: string }, { db, ip }: Omit<AccountDeps, "send">): Promise<SignedIn> {
  const source = ipBucket(ip);
  const quota = await takeAll(db, [
    { name: "ip", key: limitKey("login-ip", source), limit: LOGIN_IP },
    { name: "email", key: limitKey("login-email-ip", `${input.email} ${source}`), limit: LOGIN_EMAIL_IP },
    { name: "email", key: limitKey("login-email-ip-day", `${input.email} ${source}`), limit: LOGIN_EMAIL_IP_DAY },
    { name: "email", key: limitKey("login-email", input.email), limit: LOGIN_EMAIL },
  ]);
  if (quota.over !== null) return { result: "busy" };
  const session = newToken();
  const { data, error } = await db.rpc("account_sign_in", { p_email: input.email, p_password: input.password, p_session: hashToken(session) });
  check(error, "無法登入");
  if (data !== "ok" && data !== "second") return { result: "bad" };
  await quota.release();
  return { result: data, session };
}

export type SessionUser = { id: string; email: string; canReset: boolean };

export async function readSession(session: string | undefined, db: Db): Promise<SessionUser | null> {
  if (!session || !TOKEN.test(session)) return null;
  const { data, error } = await db.rpc("account_session", { p_session: hashToken(session) }).maybeSingle();
  check(error, "無法讀取登入狀態");
  return data && { id: data.user_id, email: data.email, canReset: data.can_reset };
}

/** 設定新密碼並登出其他裝置。只有剛從信件連結登入的人可以。 */
export async function setPassword(session: string, password: string, db: Db): Promise<"ok" | "same" | "expired"> {
  const { data, error } = await db.rpc("account_set_password", { p_session: hashToken(session), p_password: password });
  check(error, "無法更新密碼");
  return data === "ok" || data === "same" ? data : "expired";
}

export async function signOut(session: string, db: Db): Promise<void> {
  const { error } = await db.rpc("account_sign_out", { p_session: hashToken(session) });
  check(error, "無法登出");
}

/** 刪除帳號時確認密碼。猜的人要先登入，所以只限這個帳號 */
const CLOSE_TRIES = { window: HOUR, max: 10 };

/** 確認密碼後開始刪除帳號：立刻停用並登出所有裝置，資料由 eraseClosing 刪除 */
export async function closeAccount(session: string, userId: string, password: string, db: Db): Promise<"ok" | "bad" | "admin" | "expired" | "busy"> {
  const quota = await takeAll(db, [{ name: "user", key: limitKey("account-close", userId), limit: CLOSE_TRIES }]);
  if (quota.over !== null) return "busy";
  const { data, error } = await db.rpc("account_close", { p_session: hashToken(session), p_password: password });
  check(error, "無法刪除帳號");
  return data as "ok" | "bad" | "admin" | "expired";
}

/** 排程清理：過期的登入與連結，以及 7 天內沒完成驗證的帳號 */
export async function purgeAccounts(db: Db): Promise<true> {
  const { error } = await db.rpc("account_purge");
  check(error, "無法清理帳號");
  return true;
}

// ───────── 密碼規則 ─────────

/** bcrypt 只看前 72 個位元組，中文一個字佔 3 個 */
const MAX_PASSWORD_BYTES = 72;
const COMMON = /^(?:(.)\1+|p[a@]ssw[o0]rd\d*!*|qwerty\w*|1q2w3e4r\w*|abcd?1234\w*|iloveyou\d*|admin\d*|welcome\d*|letmein\d*)$/i;
const SEQUENCES = ["01234567890123456789", "98765432109876543210", "abcdefghijklmnopqrstuvwxyz"];

/** 不能用的原因；可以用時回傳 null */
export function passwordProblem(password: string, email?: string): string | null {
  if (password.length < 8) return "密碼至少 8 個字元。";
  if (Buffer.byteLength(password) > MAX_PASSWORD_BYTES) return "密碼太長了，最多 72 個英文字母或數字（中文最多 24 個字）。";
  if (/[\u0000-\u001f\u007f]/.test(password)) return "密碼不能有換行或控制字元。";
  const lower = password.toLowerCase();
  if (COMMON.test(password) || SEQUENCES.some((s) => s.includes(lower)) || lower === email || lower === email?.split("@")[0]) {
    return "這個密碼太容易被猜到，請換一組。";
  }
  return null;
}
