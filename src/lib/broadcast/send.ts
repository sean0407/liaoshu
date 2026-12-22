import "server-only";
import type { Db } from "../db/client";
import { MAIL_BATCH, newsletterDailyLimit, sendEmailBatch } from "../email/send";
import { newsletterFor } from "../email/newsletter";
import type { OutMessage } from "../flow/runner";
import { multicastLine } from "../line/client";
import { lineCredentials } from "../line/credentials";
import { hasRoom, leaveRest } from "../subrequests";
import { readButton } from "./types";

// 把已經確認的群發消息一批一批送出去。名單在確認時就固定了，這裡只負責送和記結果。

/** 一批幾個人。LINE 一次最多 500 人；信寫得長時少放一點，組信才不會超過運算時間 */
export const batchSize = (kind: "line" | "email", body: string) => (kind === "line" ? 500 : Math.min(body.length > 2000 ? MAIL_BATCH / 2 : MAIL_BATCH, newsletterDailyLimit() ?? MAIL_BATCH));
/** 認領、讀內容、最後確認、換權杖（失效時會再換一次）、送出、寫結果、標記帳號中斷 */
const BATCH_COST = 10;
const MAX_ATTEMPTS = 5;
/** LINE 與寄信服務的重送代碼都只記 24 小時，太舊的不再重送，免得有人收到兩次 */
const RETRY_WITHIN_MS = 23 * 3600 * 1000;
/** 寄信額度一直不夠時，超過三天就不寄了，內容可能已經過時 */
const WAIT_WITHIN_MS = 72 * 3600 * 1000;

const UNSURE = "連線中斷，不確定這些人有沒有收到";

type Batch = { broadcast_id: string; batch: number; attempts: number; recipients: string[]; contact_point_ids: string[]; first_tried_at: string };
/** none：最後確認時已經沒有人要送 */
type Result = { result: "sent" | "retry" | "wait" | "split" | "failed" | "stop" | "none"; error?: string };

export async function sendBroadcasts(db: Db, kinds: ("line" | "email")[] = ["line", "email"]): Promise<number> {
  let sent = 0;
  let open = kinds;
  // 輪流各送一批，LINE 很多時電子報也排得到
  while (open.length > 0) {
    for (const kind of open) {
      if (!hasRoom(BATCH_COST)) return sent;
      const { data, error } = await db.rpc("claim_broadcast_batch", { p_kind: kind, p_daily: (kind === "email" ? newsletterDailyLimit() : null) ?? undefined });
      if (error) throw new Error(`無法認領群發消息：${error.message}`);
      const batch = data[0];
      const outcome = batch && (await sendBatch(db, kind, batch));
      if (outcome === "sent") sent += batch.recipients.length;
      // 組一百封信就用掉一次執行大半的運算時間
      if (batch && kind === "email" && leaveRest()) return sent;
      // 沒有要送的了；或寄信服務的額度用完，那是大家共用的，其他的也寄不出去
      if (!batch || outcome === "wait") open = open.filter((k) => k !== kind);
    }
  }
  return sent;
}

/** 送一批並記下結果。出錯只影響這一批，不會拖住別人的。 */
async function sendBatch(db: Db, kind: "line" | "email", batch: Batch): Promise<Result["result"]> {
  let outcome: Result;
  if (batch.attempts > MAX_ATTEMPTS || (batch.attempts > 1 && Date.now() - Date.parse(batch.first_tried_at) > RETRY_WITHIN_MS)) {
    outcome = { result: "failed", error: UNSURE };
  } else {
    try {
      outcome = await (kind === "line" ? sendLineBatch : sendMailBatch)(db, batch);
    } catch (err) {
      console.error(`[broadcast] ${batch.broadcast_id} 第 ${batch.batch} 批出錯：`, err instanceof Error ? err.message : err);
      outcome = { result: "retry", error: "暫時無法送出，稍後會再試" };
    }
    if (outcome.result === "retry" && batch.attempts >= MAX_ATTEMPTS) outcome = { result: "failed", error: UNSURE };
  }
  if (outcome.result === "none") return "none";
  const { error } = await db.rpc("finish_broadcast_batch", { p_broadcast: batch.broadcast_id, p_batch: batch.batch, p_result: outcome.result, p_error: outcome.error ?? "" });
  // 結果沒寫進去的，五分鐘後會用同一個代碼再送一次，對方會認出來
  if (error) console.error(`[broadcast] 無法記錄 ${batch.broadcast_id} 第 ${batch.batch} 批的結果：`, error.message);
  return outcome.result;
}

/** 交給對方之前最後確認一次，回傳這一批裡還可以送的是第幾個 */
async function stillWanted(db: Db, batch: Batch): Promise<number[]> {
  const { data, error } = await db.rpc("confirm_broadcast_batch", { p_broadcast: batch.broadcast_id, p_batch: batch.batch });
  if (error) throw new Error(`無法確認收件人：${error.message}`);
  const points = new Set(data);
  return batch.contact_point_ids.flatMap((id, i) => (points.has(id) ? [i] : []));
}

async function sendLineBatch(db: Db, batch: Batch): Promise<Result> {
  const { data, error } = await db
    .from("broadcasts")
    .select("body, button, channel:channels (id, mode, status, channel_secrets (access_token_enc, meta))")
    .eq("id", batch.broadcast_id)
    .single();
  if (error) return { result: "retry", error: "暫時無法送出，稍後會再試" };
  const { channel } = data;
  if (!channel || channel.status !== "connected") return { result: "stop", error: "LINE 官方帳號已經中斷連結" };
  if (channel.mode === "simulated") return { result: "sent" };
  const secret = [channel.channel_secrets ?? []].flat()[0];
  const credentials = secret && lineCredentials(secret);
  if (!credentials) return { result: "stop", error: "LINE 官方帳號需要重新連結" };

  const wanted = await stillWanted(db, batch);
  if (wanted.length === 0) return { result: "none" };
  const button = readButton(data.button);
  const message: OutMessage = { text: data.body, buttons: button ? [{ type: "url", ...button }] : [], quickReplies: [] };
  const res = await multicastLine(credentials, wanted.map((i) => batch.recipients[i]), message, `${batch.broadcast_id}:${batch.batch}`);
  if (res.ok) return { result: "sent" };
  if (res.error.code === 190) {
    await db.from("channels").update({ status: "error", status_detail: "授權已失效，請重新連結這個帳號" }).eq("id", channel.id);
    return { result: "stop", error: "LINE 官方帳號的授權失效了，請重新連結" };
  }
  if (res.error.transient) return { result: "retry", error: "LINE 暫時沒有回應，稍後會再試" };
  // 額度用完，後面的批次也一樣送不出去；其他錯誤只影響這一批
  return { result: res.error.status === 429 ? "stop" : "failed", error: res.error.message };
}

async function sendMailBatch(db: Db, batch: Batch): Promise<Result> {
  const { data, error } = await db.from("broadcasts").select("subject, body, button, reply_to, address, created_at, workspaces (name)").eq("id", batch.broadcast_id).single();
  if (error) return { result: "retry", error: "暫時無法送出，稍後會再試" };
  const write = newsletterFor({
    organizer: data.workspaces.name,
    subject: data.subject ?? "",
    body: data.body,
    button: readButton(data.button),
    replyTo: data.reply_to,
    address: data.address ?? "",
  });
  const wanted = await stillWanted(db, batch);
  if (wanted.length === 0) return { result: "none" };
  const emails = wanted.map((i) => ({ ...write(batch.recipients[i], batch.contact_point_ids[i]), tags: { broadcast: batch.broadcast_id, point: batch.contact_point_ids[i] } }));
  const result = await sendEmailBatch(emails, `news/${batch.broadcast_id}/${batch.batch}`);
  if (result === "sent" || result === "split") return { result };
  if (result === "failed") return { result, error: "寄信服務不接受這封信的內容" };
  if (result === "retry") return { result, error: "寄信服務暫時沒有回應，稍後會再試" };
  if (Date.now() - Date.parse(data.created_at) > WAIT_WITHIN_MS) return { result: "failed", error: "寄信服務三天都寄不出去，內容可能已經過時，剩下的沒有寄" };
  return { result, error: "寄信服務暫時滿了，每小時會自動再試" };
}
