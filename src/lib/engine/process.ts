import "server-only";
import { aiConfigured } from "../ai/claude";
import { asksForHuman, grounded, harmlessClosing, sensitiveTopic, type DraftReason } from "../ai/guard";
import { demoAiReply, factsOf, generateAiReply, type AiInput, type AiResult, type AiTurn } from "../ai/reply";
import { decryptSecret } from "../crypto";
import { lineCredentials } from "../line/credentials";
import type { Database, Json } from "../database.types";
import {
  fillVariables,
  resumeAtNode,
  resumeWithText,
  startFlow,
  type ContactView,
  type OutMessage,
  type RunResult,
} from "../flow/runner";
import { decodePayload, parseFlowDefinition, parseFlowState, usesFollowerCheck, type FlowDefinition } from "../flow/types";
import { fetchProfile, type Profile } from "../meta/client";
import { fetchLineName } from "../line/client";
import { dedupeKey, type CommentEvent, type FollowEvent, type InboundEvent, type MessageEvent, type PostbackEvent } from "../meta/webhook";
import { claimByLine } from "../pages/line-entry";
import { channelActive, type Platform } from "../platforms";
import { fanText } from "@/i18n/fan";
import { pageUrl } from "../pages/contact-link";
import { readLocale } from "../pages/types";
import { asksForMyData, myDataReply } from "../fan-data";
import { getPlan, SIMULATED_AI_MONTHLY } from "../plans";
import type { Db } from "../db/client";
import { hasRoom } from "../subrequests";
import { consumeUsage, releaseUsage } from "../usage";
import { deliverQueued } from "./deliver";
import { matchKeywords, pickCampaign, pickPublicReply, type CampaignRule } from "./match";

// 事件處理引擎：Webhook 事件進來後，決定要不要回、回什麼，並把要送的訊息排進佇列。
// 這裡用的是不受 RLS 限制的連線，所以每個查詢都明確帶上 channel_id / workspace_id。

export type EngineDeps = {
  now?: () => Date;
  random?: () => number;
  /** 測試時可以換掉 AI 與平台查詢 */
  ai?: (input: AiInput) => Promise<AiResult | null>;
  profile?: (channel: ChannelRow, externalUserId: string) => Promise<Profile | null>;
};

export type Outcome = {
  status: "processed" | "ignored" | "failed" | "skipped";
  reason?: string;
  contactId?: string;
  /** 這則留言符合的留言自動回覆（顯示在留言紀錄） */
  campaignId?: string;
  /** 這個社群帳號不在系統裡，事件整筆刪掉 */
  unknown?: boolean;
};

type ChannelRow = {
  id: string;
  workspace_id: string;
  platform: Platform;
  mode: string;
  name: string;
  username: string | null;
  external_id: string;
  ai_enabled: boolean;
  ai_auto: boolean;
  ai_persona: string;
  ai_knowledge: string;
  ai_handoff_keywords: string[];
};

type ContactRow = {
  id: string;
  workspace_id: string;
  channel_id: string;
  external_user_id: string;
  username: string | null;
  display_name: string | null;
  email: string | null;
  phone: string | null;
  tags: string[];
  fields: Json;
  is_follower: boolean | null;
  needs_human: boolean;
  waiting_since: string | null;
  flow_state: Json | null;
  flow_version: number;
  last_inbound_at: string | null;
  person_id: string | null;
};

/** 粉絲的流程狀態在處理途中被另一則訊息更新了：重新讀取最新狀態再處理一次 */
class StaleContactError extends Error {}

/** 寫入 jsonb 欄位用：物件一定不是 null */
const json = (value: unknown) => value as NonNullable<Json>;

const FLOW_STATE_TTL_MS = 24 * 3600 * 1000;
/** 平台規定：粉絲最後一次傳訊後 24 小時內才能回覆 */
export const REPLY_WINDOW_MS = 24 * 3600 * 1000;
/** 平台規定：留言後 7 天內才能公開回覆或私訊 */
const COMMENT_WINDOW_MS = 7 * 24 * 3600 * 1000;
/** 私訊裡的自動訊息用粉絲的語言：訊息裡有中文字就用中文 */
const chatText = (text: string) => fanText(/[\u3400-\u9fff]/.test(text) ? "zh-TW" : "en").chat;
/** 真人剛回過的對話，多久之內 AI 不自己插話 */
const HUMAN_ACTIVE_MS = 60 * 60_000;
/** 多久沒有 AI 回覆，就算新的一段對話，要再說明一次是自動回覆 */
const NEW_CHAT_MS = 24 * 3600_000;

const ignored = (reason: string, contactId?: string): Outcome => ({ status: "ignored", reason, contactId });
const processed = (contactId: string, reason?: string): Outcome => ({ status: "processed", reason, contactId });

/** 平台記錄的時間（秒或毫秒）。沒有或比現在還晚時用現在。 */
function eventTime(timestamp: number, now: Date): Date {
  const ms = timestamp < 1e12 ? timestamp * 1000 : timestamp;
  return new Date(Number.isFinite(ms) && ms > 0 ? Math.min(ms, now.getTime()) : now.getTime());
}

function toView(contact: ContactRow): ContactView {
  const fields: Record<string, string> = {};
  if (typeof contact.fields === "object" && contact.fields !== null && !Array.isArray(contact.fields)) {
    for (const [k, v] of Object.entries(contact.fields)) if (typeof v === "string") fields[k] = v;
  }
  return {
    tags: contact.tags,
    email: contact.email,
    phone: contact.phone,
    fields,
    is_follower: contact.is_follower,
    username: contact.username,
    display_name: contact.display_name,
  };
}

// ───────────────────────── 寫入事件 ─────────────────────────

/** 把解析好的事件存進 webhook_events。重複的事件（Meta 重送）會被唯一鍵擋掉，回傳的只有新事件的 id。 */
export async function ingestEvents(db: Db, events: InboundEvent[]): Promise<string[]> {
  if (events.length === 0) return [];
  const rows = events.map((event) => ({
    dedupe_key: dedupeKey(event),
    platform: event.platform,
    channel_external_id: event.channelExternalId,
    kind: event.kind,
    from_id: event.fromId,
    payload: json(event),
  }));
  const { data, error } = await db
    .from("webhook_events")
    .upsert(rows, { onConflict: "dedupe_key", ignoreDuplicates: true })
    .select("id");
  if (error) throw new Error(`無法寫入事件：${error.message}`);
  return (data ?? []).map((r) => r.id);
}

// ───────────────────────── 處理單一事件 ─────────────────────────

export async function processEvent(db: Db, eventId: string, deps: EngineDeps = {}): Promise<Outcome> {
  const { data: claimed, error } = await db.rpc("claim_webhook_event", { p_id: eventId });
  if (error) throw new Error(`無法領取事件：${error.message}`);
  const row = claimed?.[0];
  if (!row) return { status: "skipped", reason: "事件已被處理或正在處理中" };

  let outcome: Outcome;
  try {
    outcome = await handle(db, row.payload as unknown as InboundEvent, row.created_at, deps);
    // 帳號已經移除或刪除：連傳訊息的人是誰都不留
    const finish = () => (outcome.unknown ? db.from("webhook_events").delete().eq("id", row.id) : finishEvent(db, row.id, outcome));
    // 狀態沒寫成功就再寫一次。還是失敗的話事件會停在處理中，5 分鐘後由排程重新領取；
    // 重跑時留言靠觸發紀錄、私訊靠「這則已回覆過」的檢查，不會重複回覆。
    if ((await finish()).error) await finish();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const failed: Outcome = { status: "failed", reason: message.slice(0, 500) };
    await finishEvent(db, row.id, failed);
    return failed;
  }

  if (outcome.contactId) {
    try {
      await deliverQueued(db, outcome.contactId);
    } catch {
      // 送不出去的訊息留在佇列，由排程補送。
    }
  }
  return outcome;
}

/** 寫回事件的結果；如果是留言，同時記在那則留言上，商家在留言紀錄看得到。 */
const finishEvent = (db: Db, eventId: string, outcome: Outcome) =>
  db.rpc("finish_webhook_event", {
    p_event: eventId,
    p_status: outcome.status,
    // 產生的型別把參數標成必填，實際上資料庫函式接受 null。
    p_error: (outcome.reason ?? null) as string,
    p_campaign: (outcome.campaignId ?? null) as string,
    // 只有「沒有回覆」的原因是寫給商家看的，其他是除錯用的訊息。
    p_note: (outcome.status === "ignored" ? (outcome.reason ?? null) : null) as string,
  });

async function handle(db: Db, event: InboundEvent, receivedAt: string, deps: EngineDeps): Promise<Outcome> {
  const { data: channel, error: channelError } = await db
    .from("channels")
    .select(
      "id, workspace_id, platform, mode, name, username, external_id, status, created_at, ai_enabled, ai_auto, ai_persona, ai_knowledge, ai_handoff_keywords, workspaces (suspended_at)",
    )
    .eq("platform", event.platform)
    .eq("external_id", event.channelExternalId)
    .maybeSingle();
  // 讀取失敗要當成錯誤，事件才會重試；當成「找不到」的話這則就永遠沒人回了。以下幾處相同。
  if (channelError) throw new Error(`無法讀取社群帳號：${channelError.message}`);
  if (!channel) return { ...ignored("找不到已連結的社群帳號"), unknown: true };
  if (!channelActive(channel)) return ignored("找不到已連結的社群帳號");
  if (channel.workspaces.suspended_at) return ignored("這個帳號已經停用");
  // 帳號移除後又被別的工作區連結：之前收到的事件不是給現在這個工作區的。
  if (Date.parse(receivedAt) < Date.parse(channel.created_at)) return ignored("事件是在連結這個帳號之前收到的");
  if (event.fromId === channel.external_id || (channel.platform === "threads" && event.fromId === channel.username)) return ignored("帳號自己的留言或訊息");

  const now = deps.now?.() ?? new Date();
  for (let attempt = 0; ; attempt += 1) {
    const contact = await upsertContact(db, channel as ChannelRow, event);
    if (channel.platform === "line") await registerLineFan(db, channel as ChannelRow, contact, event as MessageEvent | PostbackEvent | FollowEvent, now);
    if (event.kind === "follow") return processed(contact.id, event.friend ? "加好友" : "封鎖");
    // 這次處理排出的訊息先保留（held），整個事件處理成功才放行送出；
    // 中途失敗或要重來時直接刪掉，不會在撤回之前被別的處理程序先送出去。
    const batch: Batch = { ids: [], ...("replyToken" in event && event.replyToken ? { reply: { token: event.replyToken, at: Date.parse(receivedAt) } } : {}) };
    try {
      const outcome =
        event.kind === "comment"
          ? await handleComment(db, channel as ChannelRow, contact, event, now, deps, batch)
          : await handleMessage(db, channel as ChannelRow, contact, event, now, deps, batch);
      await release(db, batch);
      return outcome;
    } catch (err) {
      await discard(db, batch).catch(() => undefined);
      // 同一位粉絲的另一則訊息搶先更新了流程狀態：用最新的狀態重新處理，最多重來兩次。
      if (!(err instanceof StaleContactError) || attempt >= 2) throw err;
    }
  }
}

async function upsertContact(db: Db, channel: ChannelRow, event: InboundEvent): Promise<ContactRow> {
  const columns =
    "id, workspace_id, channel_id, external_user_id, username, display_name, email, phone, tags, fields, is_follower, needs_human, flow_state, flow_version, last_inbound_at, person_id, waiting_since";
  const base = {
    workspace_id: channel.workspace_id,
    channel_id: channel.id,
    external_user_id: event.fromId,
    // 只寫入這次事件有帶的欄位，避免把已知的名稱蓋成空值。
    ...(event.kind === "comment" && event.fromUsername ? { username: event.fromUsername } : {}),
    ...(event.kind === "comment" && event.fromName ? { display_name: event.fromName } : {}),
  };
  const { data, error } = await db
    .from("contacts")
    .upsert(base, { onConflict: "channel_id,external_user_id" })
    .select(columns)
    .single();
  if (error || !data) throw new Error(`無法建立粉絲資料：${error?.message ?? "unknown"}`);
  return data as ContactRow;
}

/** LINE 上的人只要加好友或傳過訊息，就算可以再聯絡的粉絲；封鎖後就不算。模擬帳號不進粉絲名單。 */
async function registerLineFan(db: Db, channel: ChannelRow, contact: ContactRow, event: MessageEvent | PostbackEvent | FollowEvent, now: Date) {
  if (channel.mode === "simulated") return;
  const follow = event.kind === "follow" ? event.friend : null;
  if (follow === null && contact.person_id && contact.is_follower !== false) return;
  if (!contact.display_name && follow !== false) {
    const { data: secret, error } = await db.from("channel_secrets").select("access_token_enc, meta").eq("channel_id", channel.id).maybeSingle();
    if (error) throw new Error(`無法讀取帳號設定：${error.message}`);
    const credentials = secret && lineCredentials(secret);
    contact.display_name = credentials ? await fetchLineName(credentials, contact.external_user_id) : null;
    if (contact.display_name) await db.from("contacts").update({ display_name: contact.display_name }).eq("id", contact.id);
  }
  const { error } = await db.rpc("line_fan", { p_contact: contact.id, p_friend: follow as boolean, p_at: eventTime(event.timestamp, now).toISOString() });
  if (error) throw new Error(`無法登記 LINE 好友：${error.message}`);
}

// ───────────────────────── 排入要送的訊息 ─────────────────────────

/** 這次事件處理排出、還在保留中的訊息 */
type Batch = { ids: string[]; /** LINE 的回覆代碼：一分鐘內用它回覆不佔訊息額度 */ reply?: { token: string; at: number } };

type QueueItem = {
  kind: "public_reply" | "private_reply" | "dm";
  message: OutMessage;
  source: "campaign" | "flow" | "ai" | "system";
  campaignId?: string | null;
  commentId?: string;
  /** 這則回覆是為了哪個活動頁：送出前確認活動還開著，私訊的按鈕換成這個人專屬的一次性連結 */
  page?: { id: string; slug: string };
};

/**
 * replyTo：這批訊息是在回覆哪一則進站訊息（平台的訊息 ID）。
 * 事件重試時用它判斷「這則已經回覆過」，不會重複回覆。
 */
async function queue(
  db: Db,
  batch: Batch,
  contact: ContactRow,
  items: QueueItem[],
  now: Date,
  replyTo?: string,
): Promise<string[]> {
  if (items.length === 0) return [];
  // created_at 依序加 1 毫秒，保證送出與顯示的順序。
  const rows = items.map((item, index) => ({
    workspace_id: contact.workspace_id,
    channel_id: contact.channel_id,
    contact_id: contact.id,
    direction: "out",
    kind: item.kind,
    body: item.message.text,
    payload: json({
      ...(item.commentId ? { comment_id: item.commentId } : {}),
      ...(replyTo ? { reply_to: replyTo } : {}),
      ...(batch.reply ? { reply: batch.reply } : {}),
      ...(item.page ? { page: item.page } : {}),
      ...(item.message.buttons.length > 0 ? { buttons: item.message.buttons } : {}),
      ...(item.message.quickReplies.length > 0 ? { quick_replies: item.message.quickReplies } : {}),
    }),
    source: item.source,
    campaign_id: item.campaignId ?? null,
    status: "held",
    created_at: new Date(now.getTime() + 1 + index).toISOString(),
  }));
  const { data, error } = await db.from("messages").insert(rows).select("id");
  if (error) throw new Error(`無法排入訊息：${error.message}`);
  const ids = (data ?? []).map((row) => row.id);
  batch.ids.push(...ids);
  return ids;
}

/** 撤回還在保留中的訊息（後續步驟失敗時用，讓事件重試不會重複送） */
async function unqueue(db: Db, ids: string[]): Promise<void> {
  if (ids.length > 0) await db.from("messages").delete().in("id", ids).eq("status", "held");
}

/** 事件處理成功：把保留中的訊息放行，交給送出佇列 */
async function release(db: Db, batch: Batch): Promise<void> {
  if (batch.ids.length === 0) return;
  const { error } = await db.from("messages").update({ status: "queued" }).in("id", batch.ids).eq("status", "held");
  if (error) throw new Error(`無法送出訊息：${error.message}`);
}

/** 事件處理失敗：丟掉這次保留的訊息 */
async function discard(db: Db, batch: Batch): Promise<void> {
  await unqueue(db, batch.ids);
  batch.ids = [];
}

/** 排進「等你回覆」，並且一定要通知 */
const waitingForHuman = (contact: ContactRow) => ({ waiting_since: contact.waiting_since ?? new Date().toISOString(), waiting_reason: "human", waiting_notified_at: null });

/** 標記為待真人處理並結束進行中的流程。和流程狀態用同一個版本號，避免被同時進來的訊息蓋掉。 */
async function markHandoff(db: Db, contact: ContactRow): Promise<void> {
  const { data, error } = await db
    .from("contacts")
    .update({ needs_human: true, ...waitingForHuman(contact), flow_state: null, flow_version: contact.flow_version + 1 })
    .eq("id", contact.id)
    .eq("flow_version", contact.flow_version)
    .select("id");
  if (error) throw new Error(`無法標記轉真人：${error.message}`);
  if (!data || data.length === 0) throw new StaleContactError("粉絲的流程狀態已被另一則訊息更新");
}

/**
 * 清掉已失效的流程狀態。和其他流程狀態的寫入一樣比對並增加版本號：
 * 沒清成功（別的訊息先改了）就重新處理；清成功後，拿舊版本的處理程序也寫不回舊狀態。
 */
async function clearFlowState(db: Db, contact: ContactRow): Promise<ContactRow> {
  const next = contact.flow_version + 1;
  const { data, error } = await db
    .from("contacts")
    .update({ flow_state: null, flow_version: next })
    .eq("id", contact.id)
    .eq("flow_version", contact.flow_version)
    .select("id");
  if (error) throw new Error(`無法更新粉絲資料：${error.message}`);
  if (!data || data.length === 0) throw new StaleContactError("粉絲的流程狀態已被另一則訊息更新");
  return { ...contact, flow_state: null, flow_version: next };
}

/**
 * 記錄粉絲傳進來的留言或訊息。同一則（平台的訊息 ID 相同）只記一次，
 * 事件重試時不會在對話紀錄裡重複出現。回傳 false 代表這則之前已經記錄過。
 */
async function recordInbound(db: Db, row: Database["public"]["Tables"]["messages"]["Insert"]): Promise<boolean> {
  const { error } = await db.from("messages").insert(row);
  if (error && error.code !== "23505") throw new Error(`無法記錄訊息：${error.message}`);
  return !error;
}

/** 把流程執行結果寫回：更新粉絲資料與流程狀態，並把訊息排進佇列 */
async function applyRun(
  db: Db,
  batch: Batch,
  contact: ContactRow,
  result: RunResult,
  now: Date,
  options: { first?: { kind: "private_reply"; commentId: string }; campaignId?: string | null; replyTo?: string } = {},
): Promise<string[]> {
  // 先排訊息再更新粉絲狀態；狀態沒寫成功就把訊息撤回，兩者要嘛都生效、要嘛都不生效。
  const queued = await queue(
    db,
    batch,
    contact,
    result.messages.map((message, index) =>
      index === 0 && options.first
        ? { kind: options.first.kind, message, source: "flow" as const, commentId: options.first.commentId, campaignId: options.campaignId }
        : { kind: "dm" as const, message, source: "flow" as const, campaignId: options.campaignId },
    ),
    now,
    options.replyTo,
  );

  const update: Database["public"]["Tables"]["contacts"]["Update"] = {
    flow_state: result.state,
    flow_version: contact.flow_version + 1,
  };
  if (result.patch.tags) update.tags = result.patch.tags;
  if (result.patch.email) update.email = result.patch.email;
  if (result.patch.phone) update.phone = result.patch.phone;
  if (result.patch.fields) update.fields = result.patch.fields;
  if (result.needsHuman) Object.assign(update, { needs_human: true }, contact.needs_human ? {} : waitingForHuman(contact));
  // 只在版本號沒變時才寫入：同一位粉絲的另一則訊息已經先更新流程狀態的話，這次就整個重來。
  const { data: updated, error } = await db
    .from("contacts")
    .update(update)
    .eq("id", contact.id)
    .eq("flow_version", contact.flow_version)
    .select("id");
  if (error || !updated || updated.length === 0) {
    await unqueue(db, queued);
    if (error) throw new Error(`無法更新粉絲資料：${error.message}`);
    throw new StaleContactError("粉絲的流程狀態已被另一則訊息更新");
  }
  return queued;
}

async function loadFlow(
  db: Db,
  workspaceId: string,
  flowId: string,
): Promise<{ id: string; def: FlowDefinition } | null> {
  // 一定要同時比對 workspace_id：按鈕帶回來的流程 ID 來自外部，不能直接相信。
  const { data, error } = await db
    .from("flows")
    .select("id, definition")
    .eq("id", flowId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (error) throw new Error(`無法讀取流程：${error.message}`);
  if (!data) return null;
  return { id: data.id, def: parseFlowDefinition(data.definition) };
}

// ───────────────────────── 留言 ─────────────────────────

async function handleComment(
  db: Db,
  channel: ChannelRow,
  contact: ContactRow,
  event: CommentEvent,
  now: Date,
  deps: EngineDeps,
  batch: Batch,
): Promise<Outcome> {
  // 7 天的期限從粉絲留言的時間算，不是從我們收到的時間算
  const sentAt = eventTime(event.timestamp, now);
  await recordInbound(db, {
    workspace_id: channel.workspace_id,
    channel_id: channel.id,
    contact_id: contact.id,
    direction: "in",
    kind: "comment",
    body: event.text,
    payload: json({ post_id: event.postId, comment_id: event.commentId, is_live: event.isLive, ...(event.permalink ? { permalink: event.permalink } : {}) }),
    source: "user",
    status: "received",
    external_id: event.commentId,
    created_at: sentAt.toISOString(),
  });

  // Threads 沒有私訊，也沒有回覆期限：每則回覆都排進收件匣，由真人公開回覆。
  if (channel.platform === "threads") {
    if (!(Date.parse(contact.last_inbound_at ?? "") > sentAt.getTime())) {
      const { error } = await db.from("contacts").update({ last_inbound_at: sentAt.toISOString() }).eq("id", contact.id);
      if (error) throw new Error(`無法更新粉絲資料：${error.message}`);
    }
    const { error } = await db.rpc("mark_waiting", { p_contact: contact.id, p_reason: "message", p_at: now.toISOString() });
    if (error) throw new Error(`無法排進等你回覆：${error.message}`);
    return processed(contact.id, "已排進收件匣，等你回覆");
  }

  if (now.getTime() - sentAt.getTime() >= COMMENT_WINDOW_MS) return ignored("留言超過 7 天才收到，平台不允許再回覆", contact.id);

  const { data: campaigns, error: campaignsError } = await db
    .from("campaigns")
    .select(
      "id, post_scope, post_ids, match_mode, keywords, exclude_keywords, min_mentions, starts_at, ends_at, created_at, public_reply_enabled, public_replies, flow_id, once_per_user, page_id, dm_text, page:activity_pages!campaigns_page_fk (id, slug, title, locale, status, ends_at)",
    )
    .eq("channel_id", channel.id)
    .eq("workspace_id", channel.workspace_id)
    .eq("status", "active");
  if (campaignsError) throw new Error(`無法讀取留言回覆：${campaignsError.message}`);
  const campaign = pickCampaign((campaigns ?? []) as (CampaignRule & NonNullable<typeof campaigns>[number])[], {
    text: event.text,
    postId: event.postId,
    now,
  });
  if (!campaign) return ignored("沒有符合的留言自動回覆", contact.id);
  const skip = (reason: string): Outcome => ({ ...ignored(reason, contact.id), campaignId: campaign.id });
  const { page } = campaign;
  // 活動沒開的時候整個不回：公開回覆說「已私訊你」，私訊卻打不開，比沒回更糟。
  if (campaign.page_id && (!page || page.status !== "live")) return skip("連到的活動沒有上線");
  if (page?.ends_at && Date.parse(page.ends_at) <= now.getTime()) return skip("連到的活動已經截止");

  // 靠唯一鍵擋重複：同一人在同一篇貼文只觸發一次（或同一則留言只觸發一次）。
  const key = campaign.once_per_user
    ? `${campaign.id}:${contact.id}:${event.postId ?? "-"}`
    : `${campaign.id}:${event.commentId}`;
  const { data: inserted, error: hitError } = await db
    .from("campaign_hits")
    .insert({
      workspace_id: channel.workspace_id,
      campaign_id: campaign.id,
      contact_id: contact.id,
      post_id: event.postId,
      comment_id: event.commentId,
      dedupe_key: key,
      created_at: now.toISOString(),
    })
    .select("id, usage_charged")
    .single();
  let hit = inserted;
  if (hitError || !hit) {
    if (hitError?.code !== "23505") throw new Error(`無法記錄觸發：${hitError?.message ?? "unknown"}`);
    // 已經有觸發紀錄。如果是這則留言自己上次處理到一半就中斷（例如逾時）留下的，接手把它做完；
    // 否則就是同一位粉絲觸發過了。
    const { data: existing, error: existingError } = await db
      .from("campaign_hits")
      .select("id, comment_id, completed_at, usage_charged")
      .eq("dedupe_key", key)
      .maybeSingle();
    if (existingError) throw new Error(`無法讀取觸發紀錄：${existingError.message}`);
    if (existing?.comment_id === event.commentId && existing.completed_at !== null) return { ...processed(contact.id, "這則留言已經回覆過"), campaignId: campaign.id };
    if (!existing || existing.comment_id !== event.commentId) {
      return skip("這位粉絲在這篇貼文已經回覆過了");
    }
    hit = existing;
  }
  const hitId = hit.id;

  // 從這裡開始任何一步失敗，都把觸發紀錄、額度與已排的訊息還原，
  // 事件重試時才會重新完整處理一次，不會變成「已觸發過」而漏掉回覆。
  const live = channel.mode !== "simulated";
  // 額度用觸發紀錄當代號：中斷後接手時不會再扣一次。
  const usageKey = `trigger:${hitId}`;
  let consumed = hit.usage_charged;
  const undo = async () => {
    await discard(db, batch);
    // 只還原還沒完成的觸發：「標記完成」其實成功、只是回應沒收到時，不能把它刪掉再退額度，否則重試會再回覆一次。
    const { data: removed, error } = await db
      .from("campaign_hits")
      .delete()
      .eq("id", hitId)
      .is("completed_at", null)
      .select("id");
    if (error) return;
    if (removed.length > 0 && consumed) await releaseUsage(db, channel.workspace_id, "trigger_live", now, usageKey);
  };

  try {
    // 方案額度：每月留言觸發次數。只計真實帳號，模擬帳號的測試不佔額度。
    // 接手上次中斷的觸發時，額度已經扣過就不再扣。
    if (live && !consumed) {
      const { data: workspace } = await db.from("workspaces").select("plan").eq("id", channel.workspace_id).single();
      const plan = getPlan(workspace?.plan);
      consumed = await consumeUsage(db, channel.workspace_id, "trigger_live", plan.monthlyTriggers, now, usageKey);
      if (!consumed) {
        await undo();
        return skip("本月留言觸發次數已達方案上限");
      }
      await db.from("campaign_hits").update({ usage_charged: true }).eq("id", hitId);
    }

    if (campaign.public_reply_enabled) {
      const reply = pickPublicReply(campaign.public_replies, deps.random);
      if (reply) {
        const text = fillVariables(reply, toView(contact)) || reply;
        await queue(
          db,
          batch,
          contact,
          [
            {
              kind: "public_reply",
              message: { text, buttons: [], quickReplies: [] },
              source: "campaign",
              campaignId: campaign.id,
              commentId: event.commentId,
              page: page ? { id: page.id, slug: page.slug } : undefined,
            },
          ],
          now,
        );
      }
    }

    if (page) {
      const { dm } = fanText(readLocale(page.locale));
      const text = (campaign.dm_text && fillVariables(campaign.dm_text, toView(contact))) || dm.body(page.title);
      await queue(
        db,
        batch,
        contact,
        [
          {
            kind: "private_reply",
            message: { text, buttons: [{ type: "url", title: dm.button, url: pageUrl(page.slug) }], quickReplies: [] },
            source: "campaign",
            campaignId: campaign.id,
            commentId: event.commentId,
            page: { id: page.id, slug: page.slug },
          },
        ],
        new Date(now.getTime() + 10),
      );
    } else if (campaign.flow_id) {
      const flow = await loadFlow(db, channel.workspace_id, campaign.flow_id);
      if (flow) {
        // 留言觸發的私訊只能送一則，之後要等粉絲回應。
        const result = startFlow(flow.id, flow.def, toView(contact), { singleMessage: true, now });
        await applyRun(db, batch, contact, result, new Date(now.getTime() + 10), {
          first: { kind: "private_reply", commentId: event.commentId },
          campaignId: campaign.id,
        });
      }
    }

    // 「標記觸發完成」與「放行訊息」在資料庫裡一次完成：不會標了完成卻沒送，也不會送了卻沒標完成。
    const { error: doneError } = await db.rpc("finish_campaign_hit", { p_hit: hitId, p_messages: batch.ids });
    if (doneError) throw new Error(`無法記錄觸發：${doneError.message}`);
    batch.ids = [];
  } catch (err) {
    await undo().catch(() => undefined);
    throw err;
  }
  return { ...processed(contact.id, `觸發活動 ${campaign.id}`), campaignId: campaign.id };
}

// ───────────────────────── 私訊與按鈕 ─────────────────────────

/** 流程要判斷「是否已追蹤」時，先向平台查一次最新狀態 */
async function refreshProfile(
  db: Db,
  channel: ChannelRow,
  contact: ContactRow,
  deps: EngineDeps,
): Promise<ContactRow> {
  // 粉專沒有可查詢的追蹤狀態，條件一律視為成立。
  if (channel.platform === "facebook") return { ...contact, is_follower: true };
  // LINE 會主動通知加好友與封鎖；連結之前就是好友的人沒有紀錄，能傳訊就當作是好友。
  if (channel.platform === "line") return { ...contact, is_follower: contact.is_follower ?? true };
  if (channel.mode === "simulated" || channel.platform === "threads") return contact;

  let profile: Profile | null = null;
  if (deps.profile) {
    profile = await deps.profile(channel, contact.external_user_id);
  } else {
    const { data: secret } = await db
      .from("channel_secrets")
      .select("access_token_enc")
      .eq("channel_id", channel.id)
      .maybeSingle();
    if (secret) {
      profile = await fetchProfile(channel.platform, decryptSecret(secret.access_token_enc), contact.external_user_id);
    }
  }
  if (!profile) return contact;

  const update = {
    ...(profile.isFollower !== null ? { is_follower: profile.isFollower } : {}),
    ...(profile.username ? { username: profile.username } : {}),
    ...(profile.name ? { display_name: profile.name } : {}),
  };
  if (Object.keys(update).length > 0) await db.from("contacts").update(update).eq("id", contact.id);
  return { ...contact, ...update };
}

const RECENT_COLUMNS = "id, direction, kind, body, source, payload, external_id, created_at";
type RecentRow = Pick<Database["public"]["Tables"]["messages"]["Row"], "id" | "direction" | "kind" | "body" | "source" | "payload" | "external_id" | "created_at">;

async function handleMessage(
  db: Db,
  channel: ChannelRow,
  contactInput: ContactRow,
  event: MessageEvent | PostbackEvent,
  now: Date,
  deps: EngineDeps,
  batch: Batch,
): Promise<Outcome> {
  let contact = contactInput;
  const text = event.kind === "message" ? event.text : event.title;
  const payload = event.kind === "message" ? event.quickReplyPayload : event.payload;

  // 以平台記錄的傳訊時間為準，不用處理事件的時間：事件延遲很久才處理時，
  // 不能把舊訊息當成剛收到，否則會在 24 小時時限外回覆。
  const sentAt = eventTime(event.timestamp, now);
  const expired = now.getTime() - sentAt.getTime() >= REPLY_WINDOW_MS;
  // 只往後更新，晚到的舊事件不會把較新的時間蓋掉。
  await db
    .from("contacts")
    .update({ last_inbound_at: sentAt.toISOString() })
    .eq("id", contact.id)
    .or(`last_inbound_at.is.null,last_inbound_at.lt."${sentAt.toISOString()}"`);
  const firstTime = await recordInbound(db, {
    workspace_id: channel.workspace_id,
    channel_id: channel.id,
    contact_id: contact.id,
    direction: "in",
    kind: event.kind === "postback" ? "postback" : "dm",
    body: text || (event.kind === "message" && event.hasAttachments ? (event.attachment ?? "［附件］") : ""),
    payload: json(payload ? { payload } : {}),
    source: "user",
    status: "received",
    external_id: event.mid,
    created_at: now.toISOString(),
  });
  const replyAt = new Date(now.getTime() + 10);
  const replyTo = event.mid;

  if (expired) return ignored("這則訊息超過 24 小時才收到，沒有自動回覆", contact.id);

  // 事件重試：這則訊息之前已經處理到排入回覆了，不再回一次。
  if (!firstTime) {
    // 上次處理到一半中斷留下、沒放行的訊息先清掉，再看有沒有真的回覆過。
    await db
      .from("messages")
      .delete()
      .eq("contact_id", contact.id)
      .eq("status", "held")
      .filter("payload->>reply_to", "eq", replyTo);
    const { data: replied } = await db
      .from("messages")
      .select("id")
      .eq("contact_id", contact.id)
      .eq("direction", "out")
      .neq("status", "held")
      .filter("payload->>reply_to", "eq", replyTo)
      .limit(1);
    if (replied && replied.length > 0) return processed(contact.id, "這則訊息已經回覆過");
    const { data: drafted } = await db.from("ai_drafts").select("id").eq("contact_id", contact.id).eq("reply_to", replyTo).limit(1);
    if (drafted && drafted.length > 0) return processed(contact.id, "這則訊息已經擬好草稿");
  }

  /** 自動回覆處理不了：排進「等你回覆」 */
  const wait = async (reason: string, kind: "human" | "message" = "message", holdSeconds = 0) => {
    const { error } = await db.rpc("mark_waiting", { p_contact: contact.id, p_reason: kind, p_at: now.toISOString(), p_hold_seconds: holdSeconds });
    if (error) throw new Error(`無法排進等你回覆：${error.message}`);
    return ignored(reason, contact.id);
  };

  // 0. 粉絲在活動頁選了用 LINE 領取，傳來一次性代碼
  if (channel.platform === "line" && channel.mode === "live" && event.kind === "message") {
    const replies = await claimByLine(db, contact, channel.username, text, sentAt);
    if (replies) {
      await queue(db, batch, contact, replies.map((message) => ({ kind: "dm" as const, message, source: "system" as const })), replyAt, replyTo);
      return processed(contact.id, "從活動頁用 LINE 領取");
    }
  }

  // 要查看或刪除自己的資料：不論設定了什麼規則、有沒有轉真人，都給連結
  if (event.kind === "message" && asksForMyData(text)) {
    await queue(db, batch, contact, [{ kind: "dm", message: myDataReply(contact.id, /[\u4e00-\u9fff]/.test(text) ? "zh-TW" : "en"), source: "system" }], replyAt, replyTo);
    return processed(contact.id, "給粉絲查看與刪除資料的連結");
  }

  // 1. 粉絲點了按鈕或快速回覆：接到該選項指向的步驟
  const target = decodePayload(payload);
  if (target) {
    const flow = await loadFlow(db, channel.workspace_id, target.flowId);
    if (flow) {
      if (usesFollowerCheck(flow.def)) contact = await refreshProfile(db, channel, contact, deps);
      const result = resumeAtNode(flow.id, flow.def, target.nodeId, toView(contact), { now });
      // 按鈕指向的步驟已經被刪掉時不接續，往下交給關鍵字規則或 AI，粉絲才不會石沉大海。
      if (!result.unmatched) {
        await applyRun(db, batch, contact, result, replyAt, { replyTo });
        return processed(contact.id, "接續流程（按鈕）");
      }
    }
  }

  // 已轉給真人客服：粉絲打字進來的訊息不再自動回覆（流程、關鍵字規則、AI 都暫停），等商家在收件匣處理。
  // 只有粉絲自己點按鈕（上一步）時照常接續，那是粉絲明確選的。
  if (contact.needs_human) return wait("等待真人客服回覆", "human");

  // 2. 粉絲正在流程中：把這則文字交給流程
  const state = parseFlowState(contact.flow_state);
  const stateFresh = state !== null && now.getTime() - Date.parse(state.started_at) < FLOW_STATE_TTL_MS;
  if (state && !stateFresh) contact = await clearFlowState(db, contact);
  if (state && stateFresh && text) {
    const flow = await loadFlow(db, channel.workspace_id, state.flow_id);
    if (!flow) {
      contact = await clearFlowState(db, contact);
    } else {
      if (usesFollowerCheck(flow.def)) contact = await refreshProfile(db, channel, contact, deps);
      const result = resumeWithText(flow.def, state, text, toView(contact), { now });
      if (!result.unmatched) {
        await applyRun(db, batch, contact, result, replyAt, { replyTo });
        return processed(contact.id, "接續流程（文字）");
      }
      if (result.state === null) contact = await clearFlowState(db, contact);
    }
  }

  if (!text) return wait("沒有文字內容");

  // 3. 私訊關鍵字規則
  const { data: rules, error: rulesError } = await db
    .from("dm_rules")
    .select("id, match_mode, keywords, flow_id, created_at")
    .eq("channel_id", channel.id)
    .eq("workspace_id", channel.workspace_id)
    .eq("status", "active")
    .order("created_at", { ascending: true });
  if (rulesError) throw new Error(`無法讀取私訊規則：${rulesError.message}`);
  const rule = (rules ?? []).find((r) => matchKeywords(r.match_mode as "contains_any" | "exact", r.keywords, text));
  if (rule) {
    const flow = await loadFlow(db, channel.workspace_id, rule.flow_id);
    if (flow) {
      if (usesFollowerCheck(flow.def)) contact = await refreshProfile(db, channel, contact, deps);
      const result = startFlow(flow.id, flow.def, toView(contact), { now });
      await applyRun(db, batch, contact, result, replyAt, { replyTo });
      return processed(contact.id, `觸發私訊規則 ${rule.id}`);
    }
  }

  // 4. AI 回覆
  const { data: workspace, error: workspaceError } = await db.from("workspaces").select("plan, ai_paused").eq("id", channel.workspace_id).single();
  if (workspaceError) throw new Error(`無法讀取工作區：${workspaceError.message}`);
  const aiOn = channel.ai_enabled && !workspace.ai_paused;

  // 說要找真人就停止自動回覆，並通知商家。
  // 先排通知再標記轉真人：標記失敗時通知會一起撤回，重試時重新處理一次。
  const handoff = async () => {
    await queue(db, batch, contact, [{ kind: "dm", message: { text: chatText(text).handoff, buttons: [], quickReplies: [] }, source: "system" }], replyAt, replyTo);
    await markHandoff(db, contact);
    return processed(contact.id, "粉絲要求真人客服");
  };
  const human = asksForHuman(text) || (channel.ai_enabled && matchKeywords("contains_any", channel.ai_handoff_keywords, text));
  // 沒有用 AI 的時候不替商家說話，流程與關鍵字規則也照常，只排進等你回覆並通知。
  if (!aiOn) return wait(human ? "粉絲要求真人客服" : channel.ai_enabled ? "AI 已全部暫停" : "沒有符合的規則", human ? "human" : "message");
  if (human) return handoff();

  const plan = getPlan(workspace.plan);
  const { data: latestFirst } = await db
    .from("messages")
    .select(RECENT_COLUMNS)
    .eq("contact_id", contact.id)
    .in("kind", ["dm", "private_reply", "postback"])
    .order("created_at", { ascending: false })
    .limit(12);
  const recent = latestFirst ?? [];
  // 粉絲連傳好幾則時，由最後一則一起回答，前面的不各回各的。
  const stopWaiting = () => db.from("contacts").update({ waiting_since: null, waiting_reason: null, waiting_notified_at: null }).eq("id", contact.id).eq("waiting_reason", "message");
  const superseded = async (rows: RecentRow[]) => {
    const mine = recent.find((m) => m.external_id === replyTo)?.created_at ?? now.toISOString();
    const newer = rows.find((m) => m.direction === "in" && m.kind !== "comment" && m.external_id !== replyTo && Date.parse(m.created_at) > Date.parse(mine));
    if (!newer) return null;
    const reason = "粉絲又傳了新訊息，併到後面那則一起回";
    if (rows.some((m) => m.direction === "out" && m.created_at > newer.created_at)) return ignored(reason, contact.id);
    // 後面那則可能正在處理：先排進清單但晚一點才通知，再看一次是不是已經回了，兩邊同時做完也不會留在清單上。
    const outcome = await wait(reason, "message", 90);
    const { data: answered } = await db.from("messages").select("id").eq("contact_id", contact.id).eq("direction", "out").eq("source", "ai").gt("created_at", newer.created_at).limit(1);
    if (answered && answered.length > 0) await stopWaiting();
    return outcome;
  };
  const skipped = await superseded(recent);
  if (skipped) return skipped;

  const history: AiTurn[] = [...recent]
    .reverse()
    .map((m) => ({ role: m.direction === "in" ? ("user" as const) : ("assistant" as const), text: m.body }));

  const { data: answers } = await db.from("ai_answers").select("question, answer").eq("channel_id", channel.id).order("created_at", { ascending: false }).limit(50);
  const input: AiInput = {
    channelName: channel.name,
    persona: channel.ai_persona,
    knowledge: channel.ai_knowledge,
    answers: answers ?? [],
    history,
  };
  const simulated = channel.mode === "simulated";
  const willCallAi = Boolean(deps.ai) || aiConfigured();
  const usageKind = simulated ? "ai_simulated" : "ai_live";
  // 額度用這則私訊的 ID 當代號：處理到一半中斷、事件重試時不會重複扣。
  const aiUsageKey = `ai:${channel.id}:${replyTo}`;
  let charged = false;
  let reply: AiResult | null;
  if (!willCallAi) {
    if (!simulated) return wait("尚未設定 AI 金鑰");
    reply = demoAiReply(text);
  } else {
    // 先佔用額度再呼叫 AI，每一次呼叫都算得到。真實帳號照方案額度；
    // 模擬帳號另有固定的試用則數（任何方案都能試，但不能無限呼叫），兩邊分開計算。
    const allowed = await consumeUsage(
      db,
      channel.workspace_id,
      usageKind,
      simulated ? SIMULATED_AI_MONTHLY : plan.monthlyAiReplies,
      now,
      aiUsageKey,
    );
    if (!allowed) {
      if (!simulated) return wait("本月 AI 回覆則數已達方案上限");
      reply = demoAiReply(text, "used-up");
    } else {
      charged = true;
      let failure: string | null = null;
      try {
        const answer = deps.ai ? { ok: true as const, value: await deps.ai(input) } : await generateAiReply({ db, workspaceId: channel.workspace_id, channelId: channel.id, simulated }, input);
        // 服務忙線沒有收費，丟出去讓事件晚點重試；其他失敗重試只會再花一次錢。
        if (!answer.ok && answer.reason === "busy") throw new Error("AI 服務暫時沒有回應");
        reply = answer.ok ? answer.value : null;
        if (!answer.ok && answer.reason === "budget") {
          failure = "本月 AI 總額度已用完";
          if (simulated) reply = demoAiReply(text, "used-up");
        }
      } catch (err) {
        await releaseUsage(db, channel.workspace_id, usageKind, now, aiUsageKey).catch(() => undefined);
        throw err;
      }
      // 沒有拿到 AI 寫的回覆就不算方案額度。退回失敗只留錯誤，不讓事件重試（重試會再呼叫一次 AI）。
      if (!reply || failure) {
        charged = false;
        await releaseUsage(db, channel.workspace_id, usageKind, now, aiUsageKey).catch((err: unknown) =>
          console.error(`[ai-usage] 無法退回 AI 額度：${err instanceof Error ? err.message : String(err)}`),
        );
      }
      if (failure && !reply) return wait(failure);
    }
  }

  if (!reply) return wait("AI 沒有產生回覆");
  // 寫好的回覆最後沒有用上，不算方案額度。
  const refund = async () => {
    if (charged) await releaseUsage(db, channel.workspace_id, usageKind, now, aiUsageKey).catch(() => undefined);
  };
  try {
    if (reply.handoff) return await handoff();
    // AI 想的時候，商家可能剛回覆、按了暫停或轉真人，粉絲也可能又傳了新訊息：用最新的狀態決定。
    const { data: latest, error: latestError } = await db
      .from("contacts")
      .select(`needs_human, ai_drafts (id), channels!inner (ai_enabled, ai_auto), workspaces!inner (ai_paused), messages (${RECENT_COLUMNS})`)
      .eq("id", contact.id)
      .order("created_at", { referencedTable: "messages", ascending: false })
      .limit(8, { referencedTable: "messages" })
      .single();
    if (latestError) throw new Error(`無法讀取最新狀態：${latestError.message}`);
    if (latest.needs_human || !latest.channels.ai_enabled || latest.workspaces.ai_paused) {
      await refund();
      return await wait("AI 已暫停，沒有送出", latest.needs_human ? "human" : "message");
    }
    const seen = new Set(recent.map((m) => m.id));
    const approved = (m: RecentRow) => (m.payload as { approved?: boolean } | null)?.approved === true;
    if (latest.messages.some((m) => m.direction === "out" && !seen.has(m.id) && (m.source === "agent" || approved(m)))) {
      await refund();
      return ignored("商家已經自己回覆", contact.id);
    }
    const late = await superseded(latest.messages);
    if (late) {
      await refund();
      return late;
    }

    const within = (m: RecentRow, ms: number) => now.getTime() - Date.parse(m.created_at) < ms;
    const texts = [text, ...recent.filter((m) => m.direction === "in" && within(m, NEW_CHAT_MS)).map((m) => m.body), reply.text];
    const topic = texts.map(sensitiveTopic).find(Boolean) ?? (reply.topic === "general" || reply.topic === "closing" ? null : reply.topic);
    if (reply.topic === "closing" && !topic) {
      return harmlessClosing(text) ? ignored("粉絲只是道謝或結束對話，不用回覆", contact.id) : await wait("粉絲結束對話，請看一下");
    }

    const reason: DraftReason | null = topic
      ? "sensitive"
      : !latest.channels.ai_auto
        ? "mode"
        : latest.ai_drafts || recent.some((m) => m.source === "agent" && within(m, HUMAN_ACTIVE_MS))
          ? "busy"
          : !reply.demo && !(reply.complete && grounded(reply, factsOf(input)))
            ? "unsure"
            : null;
    if (reason) {
      const { error } = await db.rpc("save_ai_draft", {
        p_contact: contact.id,
        p_reply_to: replyTo,
        p_question: text.slice(0, 2000),
        p_asked_at: now.toISOString(),
        p_body: reply.text || "收到，我確認後再回覆你。",
        p_reason: reason,
        p_topic: topic as string,
      });
      if (error) throw new Error(`無法儲存草稿：${error.message}`);
      return processed(contact.id, "AI 擬好草稿，等商家確認");
    }

    const say = (body: string, source: "ai" | "system") => ({ kind: "dm" as const, message: { text: body, buttons: [], quickReplies: [] }, source });
    const known = recent.some((m) => m.source === "ai" && !approved(m) && within(m, NEW_CHAT_MS));
    await queue(db, batch, contact, [...(known ? [] : [say(chatText(text).automatic, "system")]), say(reply.text, "ai")], replyAt, replyTo);
    // 這則把前面沒回到的一起回答了
    await stopWaiting();
  } catch (err) {
    // 回覆沒有成功送出排程就不算用量。
    await refund();
    throw err;
  }
  return processed(contact.id, "AI 回覆");
}

// ───────────────────────── 入口 ─────────────────────────

/** Webhook 與模擬器共用：寫入事件後逐一處理 */
export async function ingestAndProcess(db: Db, events: InboundEvent[], deps: EngineDeps = {}): Promise<Outcome[]> {
  const ids = await ingestEvents(db, events);
  const outcomes: Outcome[] = [];
  for (const id of ids) outcomes.push(await processEvent(db, id, deps));
  return outcomes;
}

/** 處理一個事件最多大約用幾次對外連線（含送出訊息；送出那一段自己也會看剩下夠不夠）。Webhook 那次執行只分到 30 次（continue.ts），這裡不能更大，不然剛收到的事件永遠不會當場處理。 */
const EVENT_COST = 30;
const RETRY_AFTER_MS = 5 * 60_000;

/** 排程用：重試還沒處理完或處理失敗的事件，回傳處理完幾個 */
export async function retryPendingEvents(db: Db, deps: EngineDeps = {}): Promise<number> {
  const cutoff = new Date(Date.now() - 30_000).toISOString();
  const { data: rows } = await db
    .from("webhook_events")
    .select("id")
    .in("status", ["pending", "failed", "processing"])
    .lt("created_at", cutoff)
    // 剛試過的先不碰，一次排程連跑好幾輪時才不會馬上把重試次數用完
    .or(`claimed_at.is.null,claimed_at.lt.${new Date(Date.now() - RETRY_AFTER_MS).toISOString()}`)
    .lt("attempts", 5)
    .order("created_at", { ascending: true })
    .limit(50);
  // 重試次數用完、又停在處理中的事件不會再被領取，標成失敗留下紀錄。
  const { data: stuck } = await db
    .from("webhook_events")
    .select("id")
    .eq("status", "processing")
    .gte("attempts", 5)
    .lt("claimed_at", new Date(Date.now() - 5 * 60_000).toISOString())
    .limit(10);
  for (const event of stuck ?? []) if (hasRoom(1)) await finishEvent(db, event.id, { status: "failed", reason: "重試次數已達上限" });

  return processEvents(db, (rows ?? []).map((row) => row.id), deps);
}

/** 處理剛收到、還沒有人碰過的事件：Webhook 一次收到很多、那次執行做不完時，由新的執行接著做 */
export async function processFreshEvents(db: Db, deps: EngineDeps = {}): Promise<number> {
  const { data: rows } = await db.from("webhook_events").select("id").eq("status", "pending").eq("attempts", 0).order("created_at", { ascending: true }).limit(50);
  return processEvents(db, (rows ?? []).map((row) => row.id), deps);
}

/** 依序處理事件，對外連線不夠時停下來。單一事件失敗會留在 webhook_events，由排程重試。 */
export async function processEvents(db: Db, ids: string[], deps: EngineDeps = {}): Promise<number> {
  let done = 0;
  for (const id of ids) {
    if (!hasRoom(EVENT_COST)) break;
    const outcome = await processEvent(db, id, deps).catch(() => null);
    if (outcome?.status === "processed" || outcome?.status === "ignored") done += 1;
  }
  return done;
}
