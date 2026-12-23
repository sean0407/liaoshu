import { timingSafeEqual } from "node:crypto";
import { sendBroadcasts } from "@/lib/broadcast/send";
import { retryPauseNotices } from "@/lib/email/events";
import { deliverStale } from "@/lib/engine/deliver";
import { purgeAccounts } from "@/lib/accounts";
import { processFreshEvents, retryPendingEvents } from "@/lib/engine/process";
import { notifyLimits } from "@/lib/limits";
import { notifyWaiting } from "@/lib/notify";
import { processPendingDeletions } from "@/lib/meta/deletion";
import { purgePageLeftovers } from "@/lib/pages/entries";
import { purgeExpiredRecords } from "@/lib/retention";
import { leftUnfinished, withSubrequests } from "@/lib/subrequests";
import { refreshThreadsTokens } from "@/lib/threads/refresh";
import { adminDb, type Db } from "@/lib/db/client";

// 排程補救：重試沒處理完的事件、補送卡在佇列的訊息、補做沒完成的資料刪除請求，並清掉過期的紀錄。
// 請求要帶 Authorization: Bearer <CRON_SECRET>。
// ?part=cleanup、events、messages 或 broadcasts 只做那一段。每一次執行能用的對外連線有限，worker.mjs 會分段呼叫，
// 回應的 more 是 true 時代表還沒做完，要再呼叫一次。沒有 part 就全部做一輪。
// part=fresh 是 Webhook 那次執行做不完時，接著處理剛收到的事件與要送出的訊息（見 lib/engine/continue.ts）。

export const maxDuration = 60;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const PARTS = {
  // 資料刪除請求最優先
  cleanup: { deletions: processPendingDeletions, purged: purgeExpiredRecords, pageEntries: purgePageLeftovers, accounts: purgeAccounts, limits: (db: Db) => notifyLimits(db), threadsTokens: (db: Db) => refreshThreadsTokens(db) },
  events: { events: retryPendingEvents },
  messages: { messages: deliverStale, notices: notifyWaiting },
  broadcasts: { broadcasts: sendBroadcasts, pauseNotices: retryPauseNotices },
  fresh: { events: processFreshEvents, messages: (db: Db) => deliverStale(db, 0), notices: notifyWaiting },
};

export async function GET(request: Request) {
  if (!authorized(request)) return new Response("Unauthorized", { status: 401 });
  const part = new URL(request.url).searchParams.get("part");
  if (part !== null && !Object.hasOwn(PARTS, part)) return new Response("Bad request", { status: 400 });
  const steps = Object.entries(part ? PARTS[part as keyof typeof PARTS] : { ...PARTS.cleanup, ...PARTS.events, ...PARTS.messages, ...PARTS.broadcasts });
  const db = adminDb();
  return withSubrequests(async () => {
    const report: Record<string, unknown> = {};
    let failed = false;
    for (const [name, run] of steps) {
      // 每一步各自接住錯誤，前面失敗也不會讓後面的步驟跳過。
      try {
        report[name] = await run(db);
      } catch (err) {
        console.error(`[cron] ${name} 失敗：`, err instanceof Error ? err.message : err);
        report[name] = null;
        failed = true;
      }
    }
    return Response.json({ ...report, more: leftUnfinished() }, { status: failed ? 500 : 200 });
  });
}
