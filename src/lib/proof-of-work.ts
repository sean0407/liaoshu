import "server-only";
import { createHash, createHmac, randomBytes, randomInt } from "node:crypto";
import type { Db } from "./db/client";
import { allow, limitKey } from "./rate-limit";

// 防機器人：送出前瀏覽器要先算一小題（和 ALTCHA 同一種做法），真人感覺不到，大量灌水就要花很多運算。
// 自己產生、自己檢查，不用外部服務，也不追蹤訪客。題目裡有期限與簽章，伺服器不用存；答案只能用一次。

/** 平均要試一半。手機約一兩秒，在粉絲填資料時就先算好 */
const RANGE = 50_000;
const VALID_MS = 60 * 60_000;

/** 題目：找出 n，讓 sha256(salt + n) 等於 target */
export type Challenge = { salt: string; target: string; range: number; signature: string };

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
function sign(scope: string, target: string): string {
  const secret = process.env.TOKEN_ENCRYPTION_KEY;
  if (!secret) throw new Error("TOKEN_ENCRYPTION_KEY is not set");
  return createHmac("sha256", `proof-of-work:${secret}`).update(`${scope}|${target}`).digest("base64url");
}

export function makeChallenge(scope: string, now = Date.now()): { challenge: Challenge; answer: string } {
  const salt = `${(now + VALID_MS).toString(36)}.${randomBytes(12).toString("hex")}.`;
  const n = randomInt(RANGE);
  const target = sha256(salt + n);
  const signature = sign(scope, target);
  return { challenge: { salt, target, range: RANGE, signature }, answer: `${salt}${n}.${signature}` };
}

/** 檢查答案並作廢。scope 要和出題時相同，活動頁的答案不能拿去註冊 */
export async function acceptProof(db: Db, scope: string, answer: unknown, now = Date.now()): Promise<boolean> {
  const parts = typeof answer === "string" ? /^(([0-9a-z]{6,12})\.[0-9a-f]{24}\.\d{1,6})\.([\w-]{43})$/.exec(answer) : null;
  if (!parts || parseInt(parts[2], 36) <= now) return false;
  const target = sha256(parts[1]);
  if (parts[3] !== sign(scope, target)) return false;
  return allow(db, limitKey("proof", target), { window: VALID_MS / 1000, max: 1 });
}
