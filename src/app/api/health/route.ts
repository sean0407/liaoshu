import { connection } from "next/server";
import { mailReady } from "@/lib/email/send";
import { adminDb } from "@/lib/db/client";

// 部署後與監控用：設定齊全、連得到資料庫才回 200。不說缺了什麼，只寫在伺服器紀錄。

/** 正常的結果記 5 分鐘。這個網址誰都能打，不能每次都把閒置的資料庫叫醒。 */
const REMEMBER_MS = 5 * 60_000;
let healthyUntil = 0;

function missingSettings(): string[] {
  const { APP_URL, CRON_SECRET, TOKEN_ENCRYPTION_KEY = "", NODE_ENV } = process.env;
  const checks = {
    APP_URL: Boolean(APP_URL && URL.canParse(APP_URL)),
    CRON_SECRET: Boolean(CRON_SECRET),
    TOKEN_ENCRYPTION_KEY: Buffer.from(TOKEN_ENCRYPTION_KEY, "base64").length === 32,
    寄信: mailReady(),
  };
  return NODE_ENV === "production" ? Object.entries(checks).flatMap(([name, ok]) => (ok ? [] : [name])) : [];
}

async function healthy(): Promise<boolean> {
  if (Date.now() < healthyUntil) return true;
  const missing = missingSettings();
  if (missing.length > 0) console.error("[health] 沒設定好：", missing.join("、"));
  const { error } = await adminDb().from("rate_limits").select("key", { head: true }).limit(1);
  if (error) console.error("[health] 資料庫連不上：", error.message);
  if (error || missing.length > 0) return false;
  healthyUntil = Date.now() + REMEMBER_MS;
  return true;
}

export async function GET() {
  await connection();
  const ok = await healthy();
  return Response.json({ ok, version: process.env.COMMIT ?? null }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
