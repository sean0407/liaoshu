import "server-only";
import { createHmac } from "node:crypto";
import type { Db } from "./db/client";

// 次數限制，計數存在資料庫（rate_limits）。

/** IP 與 Email 只存加了密鑰的雜湊，資料庫外流也推不回原值 */
export function limitKey(kind: string, value: string): string {
  const secret = process.env.TOKEN_ENCRYPTION_KEY;
  if (!secret) throw new Error("TOKEN_ENCRYPTION_KEY is not set");
  return `${kind}:${createHmac("sha256", `rate-limit:${secret}`).update(value).digest("base64url")}`;
}

/** IPv6 使用者拿得到整段位址，只看前 64 位元，換位址也算同一個來源 */
export function ipBucket(ip: string): string {
  if (!ip.includes(":") || ip.toLowerCase().startsWith("::ffff:")) return ip.replace(/^::ffff:/i, "");
  const [head, tail = ""] = ip.toLowerCase().split("%")[0].split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return full.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, "")).join(":");
}

/** 扣一次，還在上限內回傳 true */
export async function allow(db: Db, key: string, limit: { window: number; max: number }): Promise<boolean> {
  const { data, error } = await db.rpc("hit_rate_limit", { p_key: key, p_window_seconds: limit.window, p_max: limit.max });
  if (error) throw new Error(`無法檢查次數限制：${error.message}`);
  return data === true;
}

export type Quota<Name extends string> = { name: Name; key: string; limit: { window: number; max: number } };

/** 全部在上限內才一起扣，回傳退還用的函式；任何一項超過就都不扣，回傳那一項的名稱。 */
export async function takeAll<Name extends string>(db: Db, quotas: Quota<Name>[]): Promise<{ over: Name } | { over: null; release: () => Promise<void> }> {
  const keys = quotas.map((q) => q.key);
  const { data, error } = await db
    .rpc("take_rate_limits", { p_keys: keys, p_windows: quotas.map((q) => q.limit.window), p_maxes: quotas.map((q) => q.limit.max) })
    .single();
  if (error) throw new Error(`無法檢查次數限制：${error.message}`);
  if (data.exceeded) return { over: quotas[data.exceeded - 1].name };
  const release = async () => {
    const { error } = await db.rpc("release_rate_limits", { p_keys: keys, p_window_starts: data.window_starts });
    if (error) console.error("[rate-limit] 無法還回次數：", error.message);
  };
  return { over: null, release };
}
