import type { Db } from "./db/client";
import { monthKey } from "./plans";

// 本月用量。記在獨立的計數表（usage_counters），刪除活動、帳號或對話紀錄都不會讓用量歸零。
// 方案額度只計真實帳號；模擬帳號只有 AI 回覆另外計數（會呼叫真的 AI，所以有試用上限）。

export type UsageKind = "trigger_live" | "ai_live" | "ai_simulated" | "page_ai" | "rewrite_ai" | "entry";
export type MonthlyUsage = { triggerLive: number; aiLive: number; aiSimulated: number; pageAi: number };

/** 讀取本月用量（後台顯示用；受 RLS 限制的連線也能讀自己工作區的） */
export async function getMonthlyUsage(db: Db, workspaceId: string, now: Date = new Date()): Promise<MonthlyUsage> {
  const { data } = await db.from("usage_counters").select("kind, count").eq("workspace_id", workspaceId).eq("month", monthKey(now));
  const of = (kind: UsageKind) => data?.find((row) => row.kind === kind)?.count ?? 0;
  return { triggerLive: of("trigger_live"), aiLive: of("ai_live"), aiSimulated: of("ai_simulated"), pageAi: of("page_ai") };
}

/**
 * 佔用一個額度。還在上限內回傳 true 並累加；已達上限回傳 false。limit 為 null 代表不限。只有伺服器連線能呼叫。
 * key：這次佔用的用途代號（例如「哪一則私訊的 AI 回覆」）。同一個代號只扣一次，處理中斷後重試不會重複扣。
 */
export async function consumeUsage(
  db: Db,
  workspaceId: string,
  kind: UsageKind,
  limit: number | null,
  now: Date,
  key?: string,
): Promise<boolean> {
  const { data, error } = await db.rpc("consume_usage", {
    p_workspace: workspaceId,
    p_month: monthKey(now),
    p_kind: kind,
    // 產生的型別把參數標成必填的 number，實際上資料庫函式接受 null（不限）。
    p_limit: limit as number,
    ...(key ? { p_key: key } : {}),
  });
  if (error) throw new Error(`無法更新用量：${error.message}`);
  return data === true;
}

/** 退回一個額度（佔用之後處理失敗時用）。帶 key 時只退這個代號扣過的那一次。 */
export async function releaseUsage(db: Db, workspaceId: string, kind: UsageKind, now: Date, key?: string): Promise<void> {
  const { error } = await db.rpc("release_usage", {
    p_workspace: workspaceId,
    p_month: monthKey(now),
    p_kind: kind,
    ...(key ? { p_key: key } : {}),
  });
  if (error) throw new Error(`無法退回用量：${error.message}`);
}
