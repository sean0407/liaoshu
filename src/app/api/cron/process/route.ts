import { timingSafeEqual } from "node:crypto";
import { deliverStale } from "@/lib/engine/deliver";
import { purgeAccounts } from "@/lib/accounts";
import { retryPendingEvents } from "@/lib/engine/process";
import { processPendingDeletions } from "@/lib/meta/deletion";
import { purgePageLeftovers } from "@/lib/pages/entries";
import { purgeExpiredRecords } from "@/lib/retention";
import { adminDb } from "@/lib/db/client";

// 排程補救：重試沒處理完的事件、補送卡在佇列的訊息、補做沒完成的資料刪除請求，並清掉過期的紀錄。
// 建議每分鐘呼叫一次，請求要帶 Authorization: Bearer <CRON_SECRET>。

export const maxDuration = 60;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function step<T>(name: string, run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (err) {
    console.error(`[cron] ${name} 失敗：`, err instanceof Error ? err.message : err);
    return null;
  }
}

export async function GET(request: Request) {
  if (!authorized(request)) return new Response("Unauthorized", { status: 401 });
  const db = adminDb();
  // 資料刪除請求最優先，再清過期紀錄，最後才是重試事件與補送訊息（這兩項量大、可能用掉大部分時間）。
  // 每一步各自接住錯誤，前面失敗也不會讓後面的步驟跳過。
  const deletions = await step("deletions", () => processPendingDeletions(db));
  const purged = await step("purge", () => purgeExpiredRecords(db));
  const pageEntries = await step("page-entries", () => purgePageLeftovers(db));
  const accounts = await step("accounts", () => purgeAccounts(db));
  const events = await step("events", () => retryPendingEvents(db));
  const messages = await step("messages", () => deliverStale(db));
  const failed = [deletions, purged, pageEntries, accounts, events, messages].some((r) => r === null);
  return Response.json({ deletions, purged, pageEntries, accounts, events, messages }, { status: failed ? 500 : 200 });
}
