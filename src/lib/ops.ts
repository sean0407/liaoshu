import "server-only";
import { t } from "@/i18n/app";
import { analyticsReady, monitorSeen } from "./analytics";
import type { Db } from "./db/client";
import { mailAdmins } from "./email/admins";
import { mailReady } from "./email/send";
import { hasRoom } from "./subrequests";

// 照顧「照顧網站的東西」：每日備份與 GitHub 上的監控自己停掉時，由排程發現並寄信給平台管理員。
// 網站本身打不開、排程停擺或錯誤變多，由 GitHub 上的監控發現（scripts/monitor.mjs），兩邊互相看著。

export const BACKUP_LATE_MS = 26 * 3_600_000;
/** 監控每 15 分鐘回報一次，但 GitHub 忙的時候會延遲，太短會一直誤報 */
export const MONITOR_LATE_MINUTES = 180;

/** 讀 3 次，每件事寄信與記錄 */
const COST = 12;

/** 每一項：true 是出事、false 是正常、null 是看不出來（沒啟用或暫時讀不到），看不出來時什麼都不做 */
async function backupStopped(db: Db, now: Date): Promise<boolean> {
  // 從來沒備份過時，從資料庫建立的時間算起
  const { data, error } = await db.rpc("last_backup");
  if (error) throw new Error(`無法讀取備份時間：${error.message}`);
  return now.getTime() - Date.parse(data) > BACKUP_LATE_MS;
}

async function monitorStopped(): Promise<boolean | null> {
  if (!process.env.MONITOR_SECRET || !analyticsReady()) return null;
  try {
    return !(await monitorSeen(MONITOR_LATE_MINUTES));
  } catch (err) {
    console.warn("[ops] 看不出監控有沒有在跑：", err instanceof Error ? err.message : err);
    return null;
  }
}

/** 排程用。回傳這次寄了幾件通知。 */
export async function checkOps(db: Db, now = new Date()): Promise<number> {
  if (!mailReady() || !hasRoom(COST)) return 0;
  const [backup, monitor, alerts] = await Promise.all([backupStopped(db, now), monitorStopped(), db.rpc("ops_alerts")]);
  if (alerts.error) throw new Error(`無法讀取警報：${alerts.error.message}`);
  let sent = 0;
  for (const [name, failing] of [["backup", backup], ["monitor", monitor]] as const) {
    if (failing === null || failing === alerts.data.includes(name)) continue;
    // 先寄再記：中途斷掉時寧可多寄一次，也不要沒通知到。沒有人可以收時不記，之後有管理員了再寄。
    if ((await mailAdmins(db, t.ops.alerts[name][failing ? "failing" : "recovered"])) === 0) continue;
    const { error } = await db.rpc("set_ops_alert", { p_name: name, p_failing: failing });
    if (error) throw new Error(`無法記錄警報：${error.message}`);
    sent += 1;
  }
  return sent;
}
