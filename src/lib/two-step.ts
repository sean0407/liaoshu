import "server-only";
import { createHmac, randomBytes, randomInt } from "node:crypto";
import { renderSVG } from "uqr";
import { hashToken } from "./accounts";
import { BRAND } from "./brand";
import { decryptSecret, encryptSecret } from "./crypto";
import type { Db } from "./db/client";
import { allow, limitKey, takeAll } from "./rate-limit";

// 兩步驟驗證（TOTP，RFC 6238）與備用碼。狀態與「同一個碼只能用一次」在資料庫（db/migrations/*_two_step.sql）。

const STEP_SECONDS = 30;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** 去掉容易看錯的 0、1、i、l、o */
const CODE_LETTERS = "23456789abcdefghjkmnpqrstuvwxyz";
const CODE_COUNT = 10;
const CODE_LENGTH = 10;

/** 猜驗證碼與密碼，都以帳號計算：到得了這一步的人已經知道密碼或登入了 */
const CODE_TRIES = { window: 15 * 60, max: 5 };
const CODE_TRIES_DAY = { window: 86400, max: 30 };
const PASSWORD_TRIES = { window: 3600, max: 10 };
/** 密碼正確但驗證碼一天錯到第 5 次，就寄信告訴本人，一天一封 */
const WRONG_BEFORE_WARNING = { window: 86400, max: 4 };
const WARNING = { window: 86400, max: 1 };

/** 三種情況各算各的次數：知道密碼的人一直亂猜，本人還是能從重設密碼的信進來換掉密碼 */
type Scope = "login" | "reset" | "signed-in";

export function base32(bytes: Buffer): string {
  let bits = "";
  for (const byte of bytes) bits += byte.toString(2).padStart(8, "0");
  return bits.match(/.{1,5}/g)!.map((part) => BASE32[parseInt(part.padEnd(5, "0"), 2)]).join("");
}

/** 某個 30 秒區間的 6 位數 */
export function codeAt(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", secret).update(counter).digest();
  const offset = digest[19] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** 這個碼屬於哪個區間；手機時間差 30 秒內也接受。都不對時回傳 null */
export function stepOf(secret: Buffer, code: string, now = Date.now()): number | null {
  const current = Math.floor(now / 1000 / STEP_SECONDS);
  return [current, current - 1, current + 1].find((step) => codeAt(secret, step) === code) ?? null;
}

const newCode = () => Array.from({ length: CODE_LENGTH }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join("");
const hashCode = (userId: string, code: string) => limitKey("backup-code", `${userId} ${code}`);
const secretOf = (stored: string) => Buffer.from(decryptSecret(stored), "base64");

/** 使用者輸入的可能是 6 位數，也可能是備用碼；空格、橫線與大小寫不影響 */
function read(input: string, userId: string, stored: string) {
  const code = input.normalize("NFKC").replace(/[\s-]/g, "").toLowerCase();
  return { p_step: (/^\d{6}$/.test(code) ? stepOf(secretOf(stored), code) : null) as number, p_code: hashCode(userId, code) };
}

function check(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}：${error.message}`);
}

const codeKeys = (userId: string, scope: Scope) => [limitKey("two-step", `${scope} ${userId}`), limitKey("two-step-day", `${scope} ${userId}`)];

/** 換掉密碼後重新計算：之前用掉次數的人已經進不來了，不能讓本人等到明天 */
export async function resetLoginTries(userId: string, db: Db): Promise<void> {
  const { error } = await db.from("rate_limits").delete().in("key", [...codeKeys(userId, "login"), limitKey("two-step-wrong", userId), limitKey("two-step-warned", userId)]);
  check(error, "無法重新計算次數");
}

/** over 是 busy（等 15 分鐘）或 busy_day（一天的次數用完） */
const codeTries = (db: Db, userId: string, scope: Scope) => {
  const [short, day] = codeKeys(userId, scope);
  return takeAll(db, [
    { name: "busy", key: short, limit: CODE_TRIES },
    { name: "busy_day", key: day, limit: CODE_TRIES_DAY },
  ]);
};
type Busy = "busy" | "busy_day";

/** 這次猜錯要不要寄信提醒 */
async function shouldWarn(db: Db, userId: string): Promise<boolean> {
  return !(await allow(db, limitKey("two-step-wrong", userId), WRONG_BEFORE_WARNING)) && (await allow(db, limitKey("two-step-warned", userId), WARNING));
}

export async function twoStepState(session: string, db: Db) {
  const { data, error } = await db.rpc("account_two_step", { p_session: hashToken(session) }).maybeSingle();
  check(error, "無法讀取兩步驟驗證");
  return data;
}

export type Setup = { secret: string; link: string; qr: string };

/** 確認密碼並產生密鑰。secret 給不能掃描的人手動輸入，link 可以在同一支手機直接打開驗證 App。 */
export async function startTwoStep(session: string, password: string, db: Db): Promise<{ result: "ok"; setup: Setup } | { result: "bad" | "on" | "expired" | "busy" }> {
  const state = await twoStepState(session, db);
  if (!state || state.pending) return { result: "expired" };
  const quota = await takeAll(db, [{ name: "password", key: limitKey("password-check", state.user_id), limit: PASSWORD_TRIES }]);
  if (quota.over !== null) return { result: "busy" };
  const key = randomBytes(20);
  const { data, error } = await db.rpc("account_two_step_start", { p_session: hashToken(session), p_password: password, p_secret_enc: encryptSecret(key.toString("base64")) });
  check(error, "無法開始設定兩步驟驗證");
  if (data !== "ok") return { result: data as "bad" | "on" | "expired" };
  await quota.release();
  const secret = base32(key);
  const link = `otpauth://totp/${encodeURIComponent(`${BRAND.name}:${state.email}`)}?secret=${secret}&issuer=${encodeURIComponent(BRAND.name)}`;
  return { result: "ok", setup: { secret, link, qr: renderSVG(link, { border: 2, pixelSize: 4 }) } };
}

/** 輸入第一個驗證碼，成功後回傳備用碼（只有這一次看得到）並登出其他裝置 */
export async function enableTwoStep(session: string, input: string, db: Db): Promise<{ result: "ok"; codes: string[]; email: string } | { result: "bad" | "expired" | Busy }> {
  const state = await twoStepState(session, db);
  if (!state?.secret_enc || state.pending || state.enabled) return { result: "expired" };
  const quota = await codeTries(db, state.user_id, "signed-in");
  if (quota.over !== null) return { result: quota.over };
  const { p_step } = read(input, state.user_id, state.secret_enc);
  if (p_step === null) return { result: "bad" };
  const codes = Array.from({ length: CODE_COUNT }, newCode);
  const { data, error } = await db.rpc("account_two_step_enable", { p_session: hashToken(session), p_secret_enc: state.secret_enc, p_step, p_codes: codes.map((code) => hashCode(state.user_id, code)) });
  check(error, "無法開啟兩步驟驗證");
  if (data !== "ok") return { result: "expired" };
  await quota.release();
  return { result: "ok", codes: codes.map((code) => `${code.slice(0, 5)}-${code.slice(5)}`), email: state.email };
}

/** 登入的第二步。warn 是要寄信提醒的信箱：有人知道密碼，但驗證碼一直錯 */
export async function passTwoStep(session: string, input: string, db: Db): Promise<{ result: "ok"; canReset: boolean } | { result: "bad"; warn?: string } | { result: "expired" | Busy }> {
  const state = await twoStepState(session, db);
  if (!state?.pending) return { result: "expired" };
  const quota = await codeTries(db, state.user_id, state.can_reset ? "reset" : "login");
  if (quota.over !== null) return { result: quota.over };
  // 登入到一半時，另一個裝置剛好關閉了：重新登入就好
  if (!state.enabled) return { result: "expired" };
  const { data, error } = await db.rpc("account_two_step_pass", { p_session: hashToken(session), ...read(input, state.user_id, state.secret_enc) });
  check(error, "無法驗證");
  if (data === "bad" && !state.can_reset && (await shouldWarn(db, state.user_id))) return { result: "bad", warn: state.email };
  if (data !== "ok") return { result: data as "bad" | "expired" };
  await quota.release();
  return { result: "ok", canReset: state.can_reset };
}

/** 關閉：密碼和驗證碼（或備用碼）都要對 */
export async function disableTwoStep(session: string, password: string, input: string, db: Db): Promise<{ result: "ok"; email: string } | { result: "bad" | "expired" | Busy }> {
  const state = await twoStepState(session, db);
  if (!state?.enabled || state.pending) return { result: "expired" };
  const quota = await codeTries(db, state.user_id, "signed-in");
  if (quota.over !== null) return { result: quota.over };
  const { data, error } = await db.rpc("account_two_step_disable", { p_session: hashToken(session), p_password: password, ...read(input, state.user_id, state.secret_enc) });
  check(error, "無法關閉兩步驟驗證");
  if (data !== "ok") return { result: data as "bad" | "expired" };
  await quota.release();
  return { result: "ok", email: state.email };
}
