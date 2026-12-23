import "server-only";
import { monthKey } from "./plans";
import type { Db } from "./db/client";

// 資料保存期限：排程定期清掉不再需要的紀錄。

/** Webhook 原始事件保留天數（處理完成時內容已清空，這裡刪掉整筆紀錄，包含處理失敗的） */
export const WEBHOOK_EVENT_RETENTION_DAYS = 30;

/** 刪除過期的事件紀錄與用量代號。回傳刪除的事件筆數。 */
export async function purgeExpiredRecords(db: Db, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - WEBHOOK_EVENT_RETENTION_DAYS * 24 * 3600 * 1000).toISOString();
  const { data: events } = await db.from("webhook_events").delete().lt("created_at", cutoff).select("id");

  // 用量代號只用來避免同一件事重複扣額度，兩個月前的已經用不到。
  const twoMonthsAgo = new Date(now.getTime());
  twoMonthsAgo.setUTCMonth(twoMonthsAgo.getUTCMonth() - 2);
  await db.from("usage_events").delete().lt("month", monthKey(twoMonthsAgo));

  // 放了一個月沒處理的草稿與「等你回覆」已經不能回了（Meta 只給 24 小時），粉絲的原話不繼續留著。
  await db.from("ai_drafts").delete().lt("created_at", cutoff);
  await db.from("contacts").update({ waiting_since: null, waiting_reason: null, waiting_notified_at: null }).lt("waiting_since", cutoff);
  return events?.length ?? 0;
}
