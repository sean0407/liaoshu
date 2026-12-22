import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Db } from "../db/client";
import { hasRoom } from "../subrequests";

// Meta 資料刪除請求（Data Deletion Request Callback）。
// 使用者在 Facebook 的「應用程式與網站」移除這個 App 並要求刪除資料時，Meta 會 POST 一個 signed_request 過來。
// 我們刪除由這位使用者授權連結的社群帳號，連同這些帳號的權杖、顧客名單、對話紀錄與活動設定，
// 並回傳一個確認碼，讓使用者可以在 /data-deletion 查詢處理狀態。

export type SignedRequest = { user_id: string; issued_at: number };

/** signed_request 的有效期限：太舊的不接受，避免被重送而刪掉使用者之後重新連結的帳號 */
const MAX_AGE_SECONDS = 24 * 3600;

function base64UrlDecode(value: string): Buffer {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

/** 驗證並解開 signed_request。簽章不符、格式錯誤、演算法不對或已過期時回傳 null。 */
export function parseSignedRequest(signedRequest: string, appSecret: string, now: Date = new Date()): SignedRequest | null {
  if (!appSecret) return null;
  const parts = signedRequest.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [encodedSig, encodedPayload] = parts;

  const expected = createHmac("sha256", appSecret).update(encodedPayload, "utf8").digest();
  const actual = base64UrlDecode(encodedSig);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;

  let payload: unknown;
  try {
    payload = JSON.parse(base64UrlDecode(encodedPayload).toString("utf8"));
  } catch {
    return null;
  }
  if (typeof payload !== "object" || payload === null) return null;
  const { algorithm, user_id: userId, issued_at: issuedAt } = payload as Record<string, unknown>;
  if (typeof algorithm !== "string" || algorithm.toUpperCase() !== "HMAC-SHA256") return null;
  if (typeof userId !== "string" && typeof userId !== "number") return null;
  const id = String(userId);
  if (!/^\d{1,30}$/.test(id)) return null;
  if (typeof issuedAt !== "number" || !Number.isFinite(issuedAt)) return null;
  const age = now.getTime() / 1000 - issuedAt;
  if (age > MAX_AGE_SECONDS || age < -300) return null;
  return { user_id: id, issued_at: issuedAt };
}

/** 確認碼：只用英數字，不含任何可以推回使用者的資訊 */
export function newConfirmationCode(): string {
  return randomBytes(12).toString("hex");
}

export const CONFIRMATION_CODE_PATTERN = /^[0-9a-f]{24}$/;

/** 建立一筆刪除請求並立刻處理。回傳確認碼。處理失敗時請求會留在「處理中」，由排程重試。 */
export async function requestDeletion(db: Db, fbUserId: string): Promise<string> {
  const code = newConfirmationCode();
  const { data, error } = await db
    .from("data_deletion_requests")
    .insert({ code, fb_user_id: fbUserId })
    .select("id")
    .single();
  if (error || !data) throw new Error(`無法記錄刪除請求：${error?.message ?? "unknown"}`);
  try {
    await completeDeletion(db, data.id);
  } catch {
    // 先回確認碼給 Meta；沒刪完的由排程補做。
  }
  return code;
}

/**
 * 刪除這位 Facebook 使用者授權連結的所有社群帳號，並把請求標記為完成。
 * 只刪請求當時已經存在的授權：使用者在請求之後重新連結的帳號不受影響。
 */
export async function completeDeletion(db: Db, requestId: string): Promise<number> {
  const { data: request, error } = await db
    .from("data_deletion_requests")
    .select("id, fb_user_id, status, created_at")
    .eq("id", requestId)
    .maybeSingle();
  if (error || !request) throw new Error(`找不到刪除請求：${error?.message ?? requestId}`);
  if (request.status === "completed") return 0;

  const { data: grants, error: findError } = await db
    .from("channel_grants")
    .select("channel_id, channels (platform, external_id)")
    .eq("fb_user_id", request.fb_user_id)
    .lte("granted_at", request.created_at);
  if (findError) throw new Error(`無法查詢要刪除的帳號：${findError.message}`);
  const targets = (grants ?? []).flatMap((g) => (g.channels ? [{ id: g.channel_id, ...g.channels }] : []));

  for (const channel of targets) {
    // 先刪這個帳號收到的原始事件通知（內含留言與私訊全文），再刪帳號。
    const { error: eventsError } = await db
      .from("webhook_events")
      .delete()
      .eq("platform", channel.platform)
      .eq("channel_external_id", channel.external_id);
    if (eventsError) throw new Error(`無法刪除事件紀錄：${eventsError.message}`);
    // 刪除帳號時，權杖、授權紀錄、顧客、對話紀錄、留言活動、私訊規則會跟著一起刪除（資料表設定了連帶刪除）。
    const { error: deleteError } = await db.from("channels").delete().eq("id", channel.id);
    if (deleteError) throw new Error(`無法刪除帳號：${deleteError.message}`);
  }

  const { error: doneError } = await db
    .from("data_deletion_requests")
    // 做完就不需要再留這位使用者的 Facebook ID。
    .update({ status: "completed", channels_deleted: targets.length, completed_at: new Date().toISOString(), fb_user_id: "" })
    .eq("id", request.id);
  if (doneError) throw new Error(`無法更新刪除請求：${doneError.message}`);
  return targets.length;
}

/** 補做一個刪除請求大約用幾次對外連線：查詢、更新，加上每個帳號兩次（一般一次授權不超過 6 個帳號） */
const DELETION_COST = 15;

/** 排程用：補做還沒完成的刪除請求 */
export async function processPendingDeletions(db: Db): Promise<number> {
  const { data: pending } = await db
    .from("data_deletion_requests")
    .select("id")
    .eq("status", "received")
    .order("created_at", { ascending: true })
    .limit(20);
  let done = 0;
  for (const row of pending ?? []) {
    if (!hasRoom(DELETION_COST)) break;
    try {
      await completeDeletion(db, row.id);
      done += 1;
    } catch {
      // 下次排程再試。
    }
  }
  return done;
}
