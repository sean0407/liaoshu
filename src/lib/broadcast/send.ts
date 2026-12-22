import "server-only";
import type { Db } from "../db/client";
import type { OutMessage } from "../flow/runner";
import { multicastLine } from "../line/client";
import { lineCredentials } from "../line/credentials";
import { hasRoom } from "../subrequests";
import { readButton } from "./types";

// 把已經確認的群發消息一批一批送出去。名單在確認時就固定了，這裡只負責送和記結果。

/** LINE 一次最多 500 人 */
export const LINE_BROADCAST_BATCH = 500;
/** 認領、讀內容、換權杖（失效時會再換一次）、送出、寫結果、標記帳號中斷 */
const BATCH_COST = 9;
const MAX_ATTEMPTS = 5;
/** LINE 的重送代碼只記 24 小時，太舊的不再重送，免得有人收到兩次 */
const RETRY_WITHIN_MS = 23 * 3600 * 1000;

type Result = { result: "sent" | "retry" | "failed" | "stop"; error?: string };

export async function sendBroadcasts(db: Db): Promise<number> {
  let sent = 0;
  while (hasRoom(BATCH_COST)) {
    const { data, error } = await db.rpc("claim_broadcast_batch", { p_kind: "line" });
    if (error) throw new Error(`無法認領群發消息：${error.message}`);
    const batch = data[0];
    if (!batch) break;
    const outcome = await sendLineBatch(db, batch);
    const finished = await db.rpc("finish_broadcast_batch", { p_broadcast: batch.broadcast_id, p_batch: batch.batch, p_result: outcome.result, p_error: outcome.error ?? "" });
    // 結果沒寫進去的，五分鐘後會用同一個代碼再送一次，LINE 會認出來
    if (finished.error) throw new Error(`無法記錄群發結果：${finished.error.message}`);
    if (outcome.result === "sent") sent += batch.recipients.length;
  }
  return sent;
}

async function sendLineBatch(db: Db, batch: { broadcast_id: string; batch: number; attempts: number; recipients: string[] }): Promise<Result> {
  const { data, error } = await db
    .from("broadcasts")
    .select("body, button, created_at, channel:channels (id, mode, status, channel_secrets (access_token_enc, meta))")
    .eq("id", batch.broadcast_id)
    .single();
  if (error) return { result: "retry", error: "暫時無法送出，稍後會再試" };
  const { channel } = data;
  if (!channel || channel.status !== "connected") return { result: "stop", error: "LINE 官方帳號已經中斷連結" };
  if (channel.mode === "simulated") return { result: "sent" };
  if (batch.attempts > 1 && Date.now() - Date.parse(data.created_at) > RETRY_WITHIN_MS) return { result: "failed", error: "連線中斷，不確定這些人有沒有收到" };
  const secret = [channel.channel_secrets ?? []].flat()[0];
  const credentials = secret && lineCredentials(secret);
  if (!credentials) return { result: "stop", error: "LINE 官方帳號需要重新連結" };

  const button = readButton(data.button);
  const message: OutMessage = { text: data.body, buttons: button ? [{ type: "url", ...button }] : [], quickReplies: [] };
  const res = await multicastLine(credentials, batch.recipients, message, `${batch.broadcast_id}:${batch.batch}`);
  if (res.ok) return { result: "sent" };
  if (res.error.code === 190) {
    await db.from("channels").update({ status: "error", status_detail: "授權已失效，請重新連結這個帳號" }).eq("id", channel.id);
    return { result: "stop", error: "LINE 官方帳號的授權失效了，請重新連結" };
  }
  if (res.error.transient && batch.attempts < MAX_ATTEMPTS) return { result: "retry", error: "LINE 暫時沒有回應，稍後會再試" };
  // 額度用完或內容不被接受，後面的批次也一樣送不出去
  return { result: res.error.transient ? "failed" : "stop", error: res.error.unsure ? "連線中斷，不確定這些人有沒有收到" : res.error.message };
}
