import "server-only";
import { decryptSecret, encryptSecret } from "../crypto";
import type { Db } from "../db/client";
import { refreshThreadsToken } from "../meta/oauth";
import { hasRoom } from "../subrequests";

const DAY = 86_400_000;
/** 換一個帳號的權杖用幾次對外連線：向 Threads 換、寫回 */
const REFRESH_COST = 2;

/** 排程用：Threads 的權杖只有 60 天，剩不到 30 天就換新的。一天最多試一次，換不到的到期前 14 天後台會請商家重新連結。 */
export async function refreshThreadsTokens(db: Db, now = Date.now()): Promise<number> {
  const { data, error } = await db
    .from("channel_secrets")
    .select("channel_id, access_token_enc, token_expires_at, channels!inner (platform, mode, status)")
    .eq("channels.platform", "threads")
    .eq("channels.mode", "live")
    .eq("channels.status", "connected")
    .gt("token_expires_at", new Date(now).toISOString())
    .lt("token_expires_at", new Date(now + 30 * DAY).toISOString())
    .lt("updated_at", new Date(now - DAY).toISOString())
    .order("updated_at", { ascending: true })
    .limit(10);
  if (error) throw new Error(`無法讀取 Threads 權杖：${error.message}`);
  let refreshed = 0;
  for (const row of data) {
    if (!hasRoom(REFRESH_COST)) break;
    // 一個帳號的權杖壞掉，不能擋住後面的
    const fresh = await Promise.resolve(row.access_token_enc)
      .then((enc) => refreshThreadsToken(decryptSecret(enc)))
      .catch(() => null);
    if (!fresh) console.error(`[threads] 頻道 ${row.channel_id} 的授權沒有延長成功，明天再試`);
    // 只在沒被商家重新連結蓋掉時寫回
    const { error: unsaved } = await db
      .from("channel_secrets")
      .update({ updated_at: new Date(now).toISOString(), ...(fresh ? { access_token_enc: encryptSecret(fresh.token), token_expires_at: fresh.expiresAt } : {}) })
      .eq("channel_id", row.channel_id)
      .eq("access_token_enc", row.access_token_enc);
    if (unsaved) console.error(`[threads] 頻道 ${row.channel_id} 的新授權沒有存成功：`, unsaved.message);
    else if (fresh) refreshed += 1;
  }
  return refreshed;
}
