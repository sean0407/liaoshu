import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

// Cloudflare 免費版每次執行最多 50 次對外連線（資料庫、Meta、寄信都算），超過會直接中斷，
// 訊息可能送到一半。排程與 Webhook 的迴圈在開始下一件事之前先看剩下夠不夠，不夠就停，留給下一次執行。
// 沒有包在 withSubrequests 裡（例如本機與測試）就不限制。

/** 留幾次給框架與估不準的部分。升級付費版後用 SUBREQUEST_LIMIT 放寬。 */
const DEFAULT_LIMIT = 45;
const store = new AsyncLocalStorage<{ used: number; limit: number; short: boolean }>();

export const subrequestLimit = () => Number(process.env.SUBREQUEST_LIMIT) || DEFAULT_LIMIT;

export const withSubrequests = <T>(run: () => Promise<T>, limit = subrequestLimit()): Promise<T> => store.run({ used: 0, limit, short: false }, run);

/** 每次對外連線之前呼叫 */
export function countSubrequest() {
  const current = store.getStore();
  if (current) current.used += 1;
}

export const subrequestsUsed = () => store.getStore()?.used ?? 0;

/** 剩下的次數夠不夠再做一件要用 cost 次連線的事。不夠的話呼叫的人要停下來，這裡會記住還有事沒做完。 */
export function hasRoom(cost: number): boolean {
  const current = store.getStore();
  if (!current) return true;
  const enough = current.limit - current.used >= cost;
  if (!enough) current.short = true;
  return enough;
}

/** 剛做完很花運算的事（免費版每次執行只有 10 毫秒）：其他的留給下一次執行。沒有限制時回傳 false。 */
export function leaveRest(): boolean {
  const current = store.getStore();
  if (current) current.short = true;
  return current !== undefined;
}

/** 有沒有提早停下來，還要再執行一次 */
export const leftUnfinished = () => store.getStore()?.short ?? false;
