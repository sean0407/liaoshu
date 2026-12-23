import "server-only";
import { decryptSecret } from "./crypto";
import type { Db } from "./db/client";
import { accountMail } from "./email/account-mail";
import { mailReady, sendEmail } from "./email/send";
import { flushErasedNow } from "./erased";
import { unsubscribeAccount } from "./meta/oauth";
import { hasRoom } from "./subrequests";

// 商家自己刪除帳號的後半段。前半段是 account_close：確認密碼後立刻停用並登出所有裝置，
// 這裡撤掉社群連線、刪除全部資料、寄信告知，最後才刪掉登入的 Email。中途失敗時帳號維持停用，由排程接著做完。

/** 一個帳號除了取消訂閱以外最多用幾次對外連線：刪社群帳號、刪資料、送出刪除紀錄（2）、寄信、刪 Email */
const COST = 6;
/** 信一直寄不出去時，最多把 Email 多留這麼久 */
const KEEP_EMAIL_MS = 86_400_000;

type Closing = { user_id: string; email: string; closing_at: string; channels: { id: string; external: string; token: string }[] };

/** 做完還在等的帳號，回傳刪完幾個。一個失敗不影響下一個，最後再一起回報。 */
export async function eraseClosing(db: Db): Promise<number> {
  let erased = 0;
  const failures: unknown[] = [];
  while (hasRoom(COST + 2)) {
    const { data, error } = await db.rpc("accounts_closing", { p_limit: 1 });
    if (error) throw new Error(`無法讀取要刪除的帳號：${error.message}`);
    if (data.length === 0) break;
    try {
      if (await eraseOne(db, data[0] as Closing)) erased += 1;
    } catch (err) {
      failures.push(err);
    }
  }
  if (failures.length > 0) throw failures[0];
  return erased;
}

/** 回傳有沒有全部做完；沒做完的留給下一輪 */
async function eraseOne(db: Db, { user_id: id, email, closing_at, channels }: Closing): Promise<boolean> {
  const stopped: string[] = [];
  for (const channel of channels) {
    if (!hasRoom(COST + 1)) break;
    // 取消訂閱失敗不影響刪除：權杖會一起刪掉，之後送來的事件也會因為找不到帳號而被拒絕。
    // LINE 和 Threads 沒有替單一帳號取消接收的功能。
    await Promise.resolve()
      .then(() => unsubscribeAccount(channel.external, decryptSecret(channel.token)))
      .catch(() => console.warn("[closing] 有一個社群帳號取消訂閱失敗，照樣刪除"));
    stopped.push(channel.id);
  }
  // 連線次數不夠一次做完：先刪掉處理過的，下一輪從剩下的開始
  if (stopped.length < channels.length) {
    const { error } = await db.from("channels").delete().in("id", stopped);
    if (error) throw new Error(`無法刪除社群帳號：${error.message}`);
    return false;
  }
  const { data: done, error } = await db.rpc("account_erase", { p_user: id });
  if (error) throw new Error(`無法刪除帳號：${error.message}`);
  if (!done) return false;
  await flushErasedNow(db);
  if (mailReady()) {
    try {
      await sendEmail(accountMail(email, { kind: "closed" }));
    } catch (err) {
      console.error("[closing] 刪除完成的信沒寄出：", err instanceof Error ? err.message : err);
      if (Date.now() - Date.parse(closing_at) < KEEP_EMAIL_MS) return false;
    }
  }
  const { error: forgetError } = await db.rpc("account_forget", { p_user: id });
  if (forgetError) throw new Error(`無法刪除登入資料：${forgetError.message}`);
  return true;
}
