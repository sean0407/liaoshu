import "server-only";
import { recordErased } from "./analytics";
import type { Db } from "./db/client";
import { hasRoom } from "./subrequests";

// 資料庫從備份還原時，備份之後才刪掉的人會跟著回來，要照紀錄再刪一次（scripts/erase-again.mjs）。
// 紀錄由資料庫的 trigger 在刪除的同一筆交易裡寫下（ops.erased），這裡送到資料庫以外保存；沒送成的由排程接著送。

/** 一輪最多送幾批，每批最多 100 筆 */
const BATCHES = 20;

/** 把還沒送出的刪除紀錄送到 Analytics Engine，回傳送了幾批。失敗不影響刪除本身，排程會再送。 */
export async function flushErased(db: Db, rounds = 1): Promise<number> {
  let total = 0;
  for (let round = 0; round < rounds && hasRoom(2); round += 1) {
    const { data, error } = await db.rpc("erased_waiting", { p_batches: BATCHES });
    if (error) throw new Error(`無法讀取刪除紀錄：${error.message}`);
    const sent = data.filter(({ batch, items }) => recordErased(items, batch)).map(({ batch }) => batch);
    if (sent.length === 0) break;
    const { error: sentError } = await db.rpc("erased_sent", { p_batches: sent });
    if (sentError) throw new Error(`無法更新刪除紀錄：${sentError.message}`);
    total += sent.length;
    if (data.length < BATCHES) break;
  }
  return total;
}

/** 使用者剛刪完時馬上送一次，不等排程 */
export const flushErasedNow = (db: Db) => flushErased(db).catch((err: unknown) => console.error("[erased] 刪除紀錄還沒送出，留給排程：", err instanceof Error ? err.message : err));
