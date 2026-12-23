import "server-only";
import { decryptSecret } from "../crypto";
import type { OutMessage } from "../flow/runner";
import { LINE_BATCH, sendLine, type LineCredentials } from "../line/client";
import { lineCredentials } from "../line/credentials";
import { sendOutgoing, type Outgoing, type SendResult } from "../meta/client";
import { channelActive, type MetaPlatform, type Platform } from "../platforms";
import type { Db } from "../db/client";
import { pageOpen, personalPageUrl } from "../pages/contact-link";
import { hasRoom } from "../subrequests";
import { sendThreadsReply } from "../threads/client";

// 發送佇列：把 messages 裡 status = queued 的訊息送出去。
// 模擬帳號不打 Meta API，直接標記為 simulated。

const MAX_ATTEMPTS = 3;

type QueuedRow = {
  id: string;
  workspace_id: string;
  channel_id: string;
  contact_id: string;
  kind: string;
  body: string;
  payload: unknown;
  attempts: number;
};

type ChannelInfo = { id: string; platform: Platform; mode: string; externalId: string; token: string | null; line?: LineCredentials | null };

function payloadOf(row: QueuedRow): { comment_id?: string; container?: string; buttons?: OutMessage["buttons"]; quick_replies?: OutMessage["quickReplies"]; page?: { id: string; slug: string }; reply?: { token: string; at: number } } {
  return typeof row.payload === "object" && row.payload !== null ? (row.payload as Record<string, never>) : {};
}

function messageOf(row: QueuedRow): OutMessage {
  const payload = payloadOf(row);
  return { text: row.body, buttons: payload.buttons ?? [], quickReplies: payload.quick_replies ?? [] };
}

function toOutgoing(row: QueuedRow, recipientId: string): Outgoing | null {
  const payload = payloadOf(row);
  const message = messageOf(row);
  if (row.kind === "public_reply") {
    return payload.comment_id ? { kind: "public_reply", commentId: payload.comment_id, text: row.body } : null;
  }
  if (row.kind === "private_reply") {
    return payload.comment_id ? { kind: "private_reply", commentId: payload.comment_id, message } : null;
  }
  if (row.kind === "dm") return { kind: "dm", recipientId, message };
  return null;
}

async function loadChannel(db: Db, channelId: string): Promise<ChannelInfo | null> {
  const { data: channel } = await db
    .from("channels")
    .select("id, platform, mode, status, external_id, workspaces (suspended_at)")
    .eq("id", channelId)
    .maybeSingle();
  if (!channel || !channelActive(channel) || channel.workspaces.suspended_at) return null;
  if (channel.mode === "simulated") {
    return { id: channel.id, platform: channel.platform as Platform, mode: channel.mode, externalId: channel.external_id, token: null };
  }
  const { data: secret } = await db
    .from("channel_secrets")
    .select("access_token_enc, meta")
    .eq("channel_id", channelId)
    .maybeSingle();
  if (!secret) return null;
  const platform = channel.platform as Platform;
  const info = { id: channel.id, platform, mode: channel.mode, externalId: channel.external_id };
  return platform === "line" ? { ...info, token: null, line: lineCredentials(secret) } : { ...info, token: decryptSecret(secret.access_token_enc) };
}

/** LINE 的回覆代碼一分鐘內有效，留一點時間給連線 */
const LINE_REPLY_MS = 50_000;
/** Meta 規定：粉絲最後一次傳訊後 24 小時內才能再傳私訊給他（LINE 沒有這個限制） */
const REPLY_WINDOW_MS = 24 * 3600 * 1000;
const STUCK_MS = 5 * 60 * 1000;
const RETRY_AFTER_MS = 2 * 60 * 1000;

/** 一次呼叫最多送幾則（避免單次請求跑太久，剩下的由排程補送） */
const MAX_PER_CALL = 30;
/** 送一則最多用幾次對外連線：認領、讀帳號與權杖、看活動還開不開、建立一次性連結、送出（格式不被接受或權杖過期時會再送一次）、寫結果、標記帳號中斷 */
const MESSAGE_COST = 12;

/**
 * 送出某位粉絲所有排隊中的訊息，依建立順序一則一則送。
 * 每則都由資料庫鎖住粉絲後才認領：同一位粉絲同時只會有一則訊息在送出，兩個處理程序同時跑也不會插隊。
 */
export async function deliverQueued(db: Db, contactId: string): Promise<{ sent: number; failed: number }> {
  const { data: contact } = await db
    .from("contacts")
    .select("external_user_id, last_inbound_at, is_follower")
    .eq("id", contactId)
    .maybeSingle();

  const channels = new Map<string, ChannelInfo | null>();
  const pages = new Map<string, boolean>();
  let sent = 0;
  let failed = 0;

  for (let i = 0; i < MAX_PER_CALL; i += 1) {
    // 認領之後一定要有額度寫回結果，不夠就不認領，留給下一次執行。
    if (!hasRoom(MESSAGE_COST)) break;
    const { data: claimed, error: claimError } = await db.rpc("claim_next_message", { p_contact: contactId });
    if (claimError) throw new Error(`無法認領訊息：${claimError.message}`);
    const row = claimed?.[0] as QueuedRow | undefined;
    // 沒有要送的，或另一個處理程序正在送這位粉絲的訊息（交給它接著送）。
    if (!row) break;
    const now = new Date();

    if (!channels.has(row.channel_id)) channels.set(row.channel_id, await loadChannel(db, row.channel_id));
    const channel = channels.get(row.channel_id);

    if (!channel || !contact) {
      await db.from("messages").update({ status: "failed", error: channel || !contact ? "找不到這位粉絲" : "社群帳號沒有連結，或帳號已停用" }).eq("id", row.id);
      failed += 1;
      continue;
    }

    // 排隊或重試時活動可能已經關了：公開回覆說「已私訊你」、私訊卻打不開，不如不送。
    const { page } = payloadOf(row);
    if (page) {
      if (!pages.has(page.id)) pages.set(page.id, await pageOpen(db, page.id));
      if (!pages.get(page.id)) {
        await db.from("messages").update({ status: "failed", error: "連到的活動已經下線或截止，沒有送出" }).eq("id", row.id);
        failed += 1;
        continue;
      }
    }

    if (channel.mode === "simulated") {
      await db.from("messages").update({ status: "simulated", sent_at: now.toISOString(), error: null }).eq("id", row.id);
      sent += 1;
      continue;
    }

    // 真實帳號的一般私訊：送出前再確認一次還在 24 小時內（訊息可能在佇列裡等了很久）。
    // 留言觸發的那一則私訊與公開回覆不受這個限制。
    if (row.kind === "dm" && channel.platform !== "line") {
      const last = contact.last_inbound_at ? Date.parse(contact.last_inbound_at) : NaN;
      if (!(now.getTime() - last < REPLY_WINDOW_MS)) {
        await db
          .from("messages")
          .update({ status: "failed", error: "粉絲超過 24 小時沒有傳訊，平台不允許再傳私訊給他" })
          .eq("id", row.id);
        failed += 1;
        continue;
      }
    }

    const outgoing = toOutgoing(row, contact.external_user_id);
    const ready = channel.platform === "line" ? channel.line && outgoing?.kind === "dm" : channel.token;
    if (!outgoing || !ready) {
      await db.from("messages").update({ status: "failed", error: "訊息內容不完整，無法送出" }).eq("id", row.id);
      failed += 1;
      continue;
    }

    // 對話紀錄裡留的是一般網址，商家點了不會把粉絲的一次性連結用掉。
    if (page && outgoing.kind === "private_reply") {
      const url = await personalPageUrl(db, { workspace_id: row.workspace_id, contact_id: row.contact_id }, page);
      outgoing.message.buttons = outgoing.message.buttons.map((button) => (button.type === "url" ? { ...button, url } : button));
    }

    const rows = [row];
    let result: SendResult;
    if (channel.platform === "line") {
      const { reply } = payloadOf(row);
      const replyToken = reply && now.getTime() - reply.at < LINE_REPLY_MS ? reply.token : undefined;
      if (!replyToken && contact.is_follower === false) {
        await db.from("messages").update({ status: "failed", error: "這位粉絲封鎖了你的 LINE 官方帳號，訊息送不到" }).eq("id", row.id);
        failed += 1;
        continue;
      }
      // 同一次回覆的幾則一起送，只算一則額度
      if (reply) {
        const { data: more, error } = await db.rpc("claim_message_batch", { p_first: row.id, p_limit: LINE_BATCH - 1 });
        if (error) {
          // 不知道後面幾則有沒有一起領到：先不送，全部放回去排隊，免得只送出第一則、其他的卡住。
          const status = row.attempts < MAX_ATTEMPTS ? "queued" : "failed";
          await db
            .from("messages")
            .update({ status, error: "暫時無法送出" })
            .eq("contact_id", contactId)
            .eq("status", "sending")
            .filter("payload->reply->>token", "eq", reply.token);
          throw new Error(`無法一起送出：${error.message}`);
        }
        rows.push(...((more ?? []) as (QueuedRow & { created_at: string })[]).sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at)));
      }
      result = await sendLine(channel.line!, contact.external_user_id, rows.map(messageOf), { id: row.id, replyToken, push: contact.is_follower !== false });
    } else if (channel.platform === "threads") {
      const payload = payloadOf(row);
      result =
        outgoing.kind === "public_reply"
          ? await sendThreadsReply(channel.token!, {
              replyTo: outgoing.commentId,
              text: outgoing.text,
              container: payload.container,
              save: async (container) => !(await db.from("messages").update({ payload: { ...payload, container } as never }).eq("id", row.id)).error,
            })
          : { ok: false, error: { message: "Threads 沒有私訊功能", code: null, status: 0, transient: false, unsure: false } };
    } else {
      result = await sendOutgoing({ platform: channel.platform as MetaPlatform, externalId: channel.externalId }, channel.token!, outgoing);
    }
    const ids = rows.map((r) => r.id);
    if (result.ok) {
      await db
        .from("messages")
        .update({
          status: "sent",
          sent_at: new Date().toISOString(),
          external_id: result.externalId,
          error: result.degraded ? "平台不接受按鈕格式，已改用純文字送出" : null,
        })
        .in("id", ids);
      sent += ids.length;
      continue;
    }

    // row.attempts 是認領時已經加 1 之後的次數。
    // 連線中斷時不知道對方收到沒有：公開回覆與一般私訊不自動重送，免得重複；
    // 留言後的私訊可以重送，平台同一則留言只收一次。
    const unsure = result.error.unsure;
    const retry = result.error.transient && row.attempts < MAX_ATTEMPTS && (!unsure || result.again || row.kind === "private_reply");
    await db
      .from("messages")
      .update({ status: retry ? "queued" : "failed", error: unsure ? "連線中斷，不確定對方有沒有收到" : result.error.message.slice(0, 500), unsure })
      .in("id", ids);
    if (!retry) failed += ids.length;
    // 存取權杖失效或被撤銷：把帳號標成中斷，後台會提示商家重新連結。
    if (result.error.code === 190 || result.error.code === 102) {
      await db
        .from("channels")
        .update({ status: "error", status_detail: "授權已失效，請重新連結這個帳號" })
        .eq("id", row.channel_id);
    }
    // 這則沒送成功就先停，避免後面的訊息插隊；要重試的由排程補送。
    break;
  }
  return { sent, failed };
}

/** 補送卡在佇列裡的訊息（例如上次遇到暫時性錯誤），回傳送出幾則 */
export async function deliverStale(db: Db, olderThanSeconds = 30): Promise<number> {
  // 送到一半就中斷的訊息（開始送出超過 5 分鐘還沒有結果）標記為失敗，不自動重送以免重複。
  // 先做這一步，卡住的訊息才不會一直擋住同一位粉絲後面的訊息。
  const stuck = new Date(Date.now() - STUCK_MS).toISOString();
  const interrupted = { status: "failed", error: "發送中斷，不確定對方有沒有收到", unsure: true };
  await db.from("messages").update(interrupted).eq("status", "sending").lt("sending_at", stuck);
  await db.from("messages").update(interrupted).eq("status", "sending").is("sending_at", null).lt("created_at", stuck);
  // 事件處理到一半就中斷、一直沒被放行的保留訊息：從來沒送出過，直接清掉。
  await db.from("messages").delete().eq("status", "held").lt("created_at", stuck);

  const cutoff = new Date(Date.now() - olderThanSeconds * 1000).toISOString();
  const { data: rows } = await db
    .from("messages")
    .select("contact_id, sending_at")
    .eq("status", "queued")
    .lt("created_at", cutoff)
    .order("created_at", { ascending: true })
    .limit(200);
  // 剛送失敗的先等兩分鐘，連續執行好幾輪時才不會馬上把重試次數用完。
  const waiting = new Set((rows ?? []).filter((r) => Date.parse(r.sending_at ?? "") > Date.now() - RETRY_AFTER_MS).map((r) => r.contact_id));
  const contactIds = [...new Set((rows ?? []).map((r) => r.contact_id))].filter((id) => !waiting.has(id));
  let done = 0;
  for (const id of contactIds) {
    if (!hasRoom(MESSAGE_COST + 1)) break;
    done += (await deliverQueued(db, id)).sent;
  }
  return done;
}
