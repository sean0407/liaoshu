"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t } from "@/i18n/app";
import { learnable } from "@/lib/ai/guard";
import { flushErasedNow } from "@/lib/erased";
import { requireContext } from "@/lib/auth";
import { deliverQueued } from "@/lib/engine/deliver";
import { normalizeEmail, normalizePhone } from "@/lib/flow/runner";
import { adminDb } from "@/lib/db/client";
import { done, fail, splitList, type ActionState } from "./types";

const WINDOW_MS = 24 * 3600 * 1000;

const NOT_WAITING = { waiting_since: null, waiting_reason: null };

const contactInput = z.object({
  id: z.string().uuid(),
  tags: z.string().max(600),
  email: z.string().trim().max(254),
  phone: z.string().trim().max(30),
});

export async function updateContactAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = contactInput.safeParse({
    id: formData.get("id"),
    tags: formData.get("tags") ?? "",
    email: formData.get("email") ?? "",
    phone: formData.get("phone") ?? "",
  });
  if (!parsed.success) return fail("資料格式不正確。");
  const email = parsed.data.email ? normalizeEmail(parsed.data.email) : null;
  const phone = parsed.data.phone ? normalizePhone(parsed.data.phone) : null;
  if (parsed.data.email && !email) return fail("Email 格式不正確。");
  if (parsed.data.phone && !phone) return fail("電話格式不正確。");

  const ctx = await requireContext();
  const { data, error } = await ctx.db
    .from("contacts")
    .update({ tags: splitList(parsed.data.tags, 20).map((t) => t.slice(0, 30)), email, phone })
    .eq("id", parsed.data.id)
    .select("id");
  if (error || !data || data.length === 0) return fail("無法儲存，請稍後再試。");
  revalidatePath("/app/contacts");
  revalidatePath("/app/inbox");
  return done("已儲存。");
}

export async function setNeedsHumanAction(contactId: string, needsHuman: boolean): Promise<ActionState> {
  if (!z.string().uuid().safeParse(contactId).success) return fail("找不到這位粉絲。");
  const ctx = await requireContext();
  const { data, error } = await ctx.db
    .from("contacts")
    .update({ needs_human: needsHuman })
    .eq("id", contactId)
    .select("id, ai_drafts (id)");
  if (error || !data || data.length === 0) return fail("無法更新，請稍後再試。");
  // 交還給自動回覆等於處理完了；還有草稿的話繼續等確認。
  if (!needsHuman) {
    const { error: waitingError } = await ctx.db.from("contacts").update(data[0].ai_drafts ? { waiting_reason: "draft" } : NOT_WAITING).eq("id", contactId).not("waiting_since", "is", null);
    if (waitingError) return fail("無法更新，請稍後再試。");
  }
  revalidatePath("/app/inbox");
  return done(needsHuman ? "已標記為待真人處理。" : "已交還給自動回覆。");
}

/**
 * 刪除一位粉絲：連同對話紀錄、觸發紀錄一起刪除，無法復原（用來處理粉絲的資料刪除要求）。
 * 客戶端不能直接刪除粉絲資料表，這裡確認是自己工作區的粉絲後用伺服器權限刪除。
 * 粉絲之後再留言或傳私訊，會被當成新粉絲重新建立。
 */
export async function deleteContactAction(contactId: string): Promise<ActionState> {
  if (!z.string().uuid().safeParse(contactId).success) return fail("找不到這位粉絲。");
  const ctx = await requireContext();
  // 刪除與相關的原始事件在資料庫裡一次完成，並限定在自己的工作區。
  const { data: result, error } = await adminDb().rpc("delete_contact", {
    p_workspace: ctx.workspace.id,
    p_contact: contactId,
  });
  if (error) return fail("無法刪除，請稍後再試。");
  if (result === "not_found") return fail("找不到這位粉絲。");
  if (result === "busy") return fail("這位粉絲有訊息正在處理或送出，請過幾秒再試一次。");
  await flushErasedNow(adminDb());
  revalidatePath("/app/contacts");
  revalidatePath("/app/inbox");
  return done("已刪除這位粉絲的資料。");
}

const replyInput = z.object({
  contactId: z.string().uuid(),
  text: z.string().trim().min(1, "請輸入訊息內容").max(300, "訊息最多 300 字"),
  draftId: z.string().uuid().nullable(),
  learn: z.boolean(),
  /** Threads：要公開回覆粉絲的哪一則 */
  messageId: z.string().uuid().nullable(),
});

/** 不用 AI 擬的這則回覆 */
export async function discardDraftAction(draftId: string): Promise<ActionState> {
  if (!z.string().uuid().safeParse(draftId).success) return fail(t.inbox.stale);
  const ctx = await requireContext();
  const { data, error } = await ctx.db.from("ai_drafts").delete().eq("id", draftId).select("contact_id");
  if (error) return fail("無法更新，請稍後再試。");
  // 只是不用這則草稿，粉絲還是在等；不用回的話要按「不用回覆」
  if (data.length > 0) await ctx.db.from("contacts").update({ waiting_reason: "message" }).eq("id", data[0].contact_id).eq("waiting_reason", "draft");
  revalidatePath("/app/inbox");
  return done(t.inbox.discarded);
}

/** 這位粉絲不用回：從「等你回覆」移除，草稿也一起丟掉 */
export async function markHandledAction(contactId: string): Promise<ActionState> {
  if (!z.string().uuid().safeParse(contactId).success) return fail("找不到這位粉絲。");
  const ctx = await requireContext();
  const { data, error } = await ctx.db.from("contacts").update(NOT_WAITING).eq("id", contactId).select("id");
  if (error || data.length === 0) return fail("無法更新，請稍後再試。");
  const { error: draftError } = await ctx.db.from("ai_drafts").delete().eq("contact_id", contactId);
  if (draftError) return fail("無法更新，請稍後再試。");
  revalidatePath("/app/inbox");
  return done(t.inbox.handledDone);
}

/** 真人客服從收件匣回覆粉絲 */
export async function sendAgentReplyAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = replyInput.safeParse({ contactId: formData.get("contactId"), text: formData.get("text"), draftId: formData.get("draftId"), learn: formData.get("learn") === "on", messageId: formData.get("messageId") });
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const ctx = await requireContext();

  const { data: contact } = await ctx.db
    .from("contacts")
    .select("id, last_inbound_at, is_follower, display_name, username, channels (mode, platform)")
    .eq("id", parsed.data.contactId)
    .maybeSingle();
  if (!contact) return fail("找不到這位粉絲。");

  if (contact.channels?.platform === "threads") {
    if (!parsed.data.messageId) return fail(t.threads.stale);
    const admin = adminDb();
    const { data: result, error } = await admin.rpc("send_public_reply", { p_workspace: ctx.workspace.id, p_contact: contact.id, p_message: parsed.data.messageId, p_body: parsed.data.text });
    if (error) return fail("無法送出訊息，請稍後再試。");
    if (result !== "sent") return fail(result === "busy" ? t.threads.busy : t.threads.stale);
    const { failed } = await deliverQueued(admin, contact.id);
    revalidatePath("/app/inbox");
    return failed > 0 ? fail("訊息送出失敗，原因已記錄在對話裡。") : done(t.inbox.sent);
  }

  // Meta 規定：只能在粉絲最後一次傳訊後的 24 小時內回覆。LINE 沒有期限，但封鎖後就送不到。
  const line = contact.channels?.platform === "line";
  if (line && contact.channels?.mode === "live" && contact.is_follower === false) return fail(t.line.fanBlocked);
  const lastInbound = contact.last_inbound_at ? Date.parse(contact.last_inbound_at) : 0;
  if (!line && !lastInbound) return fail("這位粉絲還沒有傳過私訊，平台不允許主動發訊息給他。");
  if (!line && contact.channels?.mode === "live" && Date.now() - lastInbound > WINDOW_MS) {
    return fail("距離粉絲上次傳訊已超過 24 小時，平台不允許再發訊息。要等粉絲再次傳訊後才能回覆。");
  }

  const db = adminDb();
  let question = "";
  if (parsed.data.draftId && parsed.data.learn) {
    const { data: draft } = await ctx.db.from("ai_drafts").select("question, reason").eq("id", parsed.data.draftId).maybeSingle();
    // 存下來的回答會用在別的粉絲身上，有個人資料或敏感的事就不存。
    if (draft && draft.reason !== "sensitive" && learnable(draft.question, parsed.data.text, [contact.display_name, contact.username])) question = draft.question.slice(0, 300);
  }
  const { data: sent, error } = await db.rpc("send_inbox_reply", {
    p_workspace: ctx.workspace.id,
    p_contact: contact.id,
    p_body: parsed.data.text,
    p_draft: parsed.data.draftId as string,
    p_learn_question: question,
  });
  if (error) return fail("無法送出訊息，請稍後再試。");
  if (!sent) return fail(t.inbox.stale);
  const result = await deliverQueued(db, contact.id);
  revalidatePath("/app/inbox");
  if (question) revalidatePath("/app/dm");
  if (result.failed > 0) return fail("訊息送出失敗，原因已記錄在對話裡。");
  return done(parsed.data.learn && parsed.data.draftId && !question ? t.inbox.notLearned : t.inbox.sent);
}
