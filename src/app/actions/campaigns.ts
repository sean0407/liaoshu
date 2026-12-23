"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireContext } from "@/lib/auth";
import { cleanKeywords } from "@/lib/engine/match";
import { adminDb } from "@/lib/db/client";
import { deliverQueued } from "@/lib/engine/deliver";
import { processEvent } from "@/lib/engine/process";
import { recentPosts, type Post } from "@/lib/meta/posts";
import type { MetaPlatform } from "@/lib/platforms";
import { promisesDm } from "@/lib/reply-promise";
import { withSubrequests } from "@/lib/subrequests";
import { t } from "@/i18n/app";
import { done, fail, type ActionState } from "./types";

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalDate = z
  .string()
  .nullable()
  .transform((v) => (v ? new Date(v) : null))
  .refine((d) => d === null || !Number.isNaN(d.getTime()), "日期格式不正確")
  .transform((d) => (d ? d.toISOString() : null));

const campaignInput = z
  .object({
    id: z.string().uuid().nullable(),
    channelId: z.string().uuid("請選擇社群帳號"),
    name: z.string().trim().min(1, "請輸入名稱").max(120, "名稱最多 120 字"),
    postScope: z.enum(["all", "specific"]),
    postIds: z.array(text(100)).max(100),
    matchMode: z.enum(["any", "contains_any", "contains_all", "exact"]),
    keywords: z.array(text(50)).max(50),
    excludeKeywords: z.array(text(50)).max(50),
    minMentions: z.number().int().min(0).max(5),
    publicReplyEnabled: z.boolean(),
    publicReplies: z.array(text(300)).max(10),
    flowId: z.string().uuid().nullable(),
    pageId: z.string().uuid().nullable(),
    dmText: z.string().trim().max(500, "私訊文字最多 500 字"),
    oncePerUser: z.boolean(),
    startsAt: optionalDate,
    endsAt: optionalDate,
  })
  .superRefine((v, ctx) => {
    if (v.pageId && v.flowId) ctx.addIssue({ code: "custom", message: "活動頁和私訊流程只能選一個。" });
    if (v.postScope === "specific" && v.postIds.length === 0) {
      ctx.addIssue({ code: "custom", message: "選擇「指定貼文」時，請至少選一篇貼文。" });
    }
    if (v.matchMode !== "any" && cleanKeywords(v.keywords).length === 0) {
      ctx.addIssue({ code: "custom", message: "請至少填一個觸發關鍵字，或改成「任何留言都觸發」。" });
    }
    if (v.startsAt && v.endsAt && v.endsAt <= v.startsAt) {
      ctx.addIssue({ code: "custom", message: "結束時間要晚於開始時間。" });
    }
  });

export type CampaignInput = z.input<typeof campaignInput>;

const EMPTY_PROMISE = "公開回覆說已經私訊了，但這組沒有設定私訊，粉絲會收不到。請選要私訊什麼，或改掉那句回覆。";
/** 說了會私訊，卻沒有設定要私訊什麼 */
const emptyPromise = (v: { replies: string[]; on: boolean; flow: unknown; page: unknown }) => v.on && !v.flow && !v.page && v.replies.some(promisesDm);

export async function saveCampaignAction(input: CampaignInput): Promise<ActionState & { id?: string }> {
  const parsed = campaignInput.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const v = parsed.data;
  const ctx = await requireContext();

  const row = {
    channel_id: v.channelId,
    name: v.name,
    post_scope: v.postScope,
    post_ids: v.postIds,
    match_mode: v.matchMode,
    keywords: v.keywords,
    exclude_keywords: v.excludeKeywords,
    min_mentions: v.minMentions,
    public_reply_enabled: v.publicReplyEnabled,
    public_replies: v.publicReplies,
    flow_id: v.flowId,
    page_id: v.pageId,
    dm_text: v.pageId ? v.dmText : "",
    once_per_user: v.oncePerUser,
    starts_at: v.startsAt,
    ends_at: v.endsAt,
  };

  // 用登入者身分寫入：RLS 與複合外鍵會擋掉不屬於自己工作區的帳號與流程。
  // 啟用中的不能存成「說已經私訊、實際沒有」。條件和更新放在同一次操作，剛好被別的分頁啟用也擋得住。
  const empty = emptyPromise({ replies: v.publicReplies, on: v.publicReplyEnabled, flow: v.flowId, page: v.pageId });
  const update = ctx.db.from("campaigns").update(row).eq("id", v.id ?? "");
  const query = v.id
    ? (empty ? update.neq("status", "active") : update).select("id")
    : ctx.db.from("campaigns").insert({ ...row, workspace_id: ctx.workspace.id }).select("id");
  const { data, error } = await query;
  if (!error && data.length === 0 && empty) {
    const { data: live } = await ctx.db.from("campaigns").select("id").eq("id", v.id ?? "").maybeSingle();
    if (live) return fail(EMPTY_PROMISE);
  }
  if (error || data.length === 0) return fail("無法儲存，請確認社群帳號、活動與流程是否還存在。");
  revalidatePath("/app/campaigns");
  return { ok: true, message: "已儲存。", id: data[0].id };
}

export async function setCampaignStatusAction(id: string, status: "active" | "paused"): Promise<ActionState> {
  if (!z.string().uuid().safeParse(id).success) return fail("找不到這組回覆。");
  const ctx = await requireContext();
  const { data: campaign } = await ctx.db
    .from("campaigns")
    .select("id, status, match_mode, keywords, public_reply_enabled, public_replies, flow_id, page:activity_pages!campaigns_page_fk (title, status, ends_at)")
    .eq("id", id)
    .maybeSingle();
  if (!campaign) return fail("找不到這組回覆。");

  if (status === "active") {
    const hasPublicReply = campaign.public_reply_enabled && campaign.public_replies.some((r) => r.trim());
    const { page } = campaign;
    if (emptyPromise({ replies: campaign.public_replies, on: campaign.public_reply_enabled, flow: campaign.flow_id, page })) return fail(EMPTY_PROMISE);
    if (!hasPublicReply && !campaign.flow_id && !page) return fail("還沒有設定公開回覆或私訊，啟用後不會有任何回覆。");
    if (page && (page.status !== "live" || (page.ends_at && Date.parse(page.ends_at) <= Date.now()))) {
      return fail(`「${page.title}」還沒有上線或已經截止。先把活動上線，再啟用這組回覆。`);
    }
    if (campaign.match_mode !== "any" && cleanKeywords(campaign.keywords).length === 0) {
      return fail("請先設定觸發關鍵字。");
    }
  }

  // 狀態欄位不開放客戶端直接寫，這裡在檢查完之後用伺服器權限更新。
  if (status === "active") {
    // 「數啟用中的活動」與「改成啟用」在資料庫裡一次完成，同時按兩次也不會超過方案上限；
    // 數不出來（查詢失敗）時一律不啟用。
    const { data: activated, error } = await adminDb().rpc("activate_campaign", {
      p_workspace: ctx.workspace.id,
      p_campaign: campaign.id,
      // 產生的型別把參數標成必填的 number，實際上資料庫函式接受 null（不限）。
      p_limit: ctx.plan.activeCampaigns as number,
    });
    if (error) return fail("無法更新狀態，請稍後再試。");
    if (activated !== true) {
      return fail(`${ctx.plan.name}最多同時啟用 ${ctx.plan.activeCampaigns} 組留言回覆。請先暫停其他的，或升級方案。`);
    }
  } else {
    const { error } = await adminDb()
      .from("campaigns")
      .update({ status })
      .eq("id", campaign.id)
      .eq("workspace_id", ctx.workspace.id);
    if (error) return fail("無法更新狀態，請稍後再試。");
  }
  revalidatePath("/app/campaigns");
  return done(status === "active" ? "已啟用。" : "已暫停。");
}

export async function deleteCampaignAction(id: string): Promise<ActionState> {
  if (!z.string().uuid().safeParse(id).success) return fail("找不到這組回覆。");
  const ctx = await requireContext();
  const { data, error } = await ctx.db.from("campaigns").delete().eq("id", id).select("id");
  if (error || !data || data.length === 0) return fail("無法刪除，請稍後再試。");
  revalidatePath("/app/campaigns");
  return done("已刪除。");
}

/** 編輯器挑貼文用。讀不到時回傳 null，商家還是可以自己填貼文 ID。 */
export async function listPostsAction(channelId: string): Promise<Post[] | null> {
  if (!z.string().uuid().safeParse(channelId).success) return null;
  const ctx = await requireContext();
  const { data: channel } = await ctx.db.from("channels").select("id, platform, mode, external_id").eq("id", channelId).eq("workspace_id", ctx.workspace.id).maybeSingle();
  return channel ? recentPosts(adminDb(), { ...channel, platform: channel.platform as MetaPlatform }) : null;
}

/** 重試一則沒有回覆成功的留言。已經送出的不會再送一次。 */
export async function retryCommentAction(messageId: string): Promise<ActionState> {
  // 同一位粉絲可能有很多則在排隊；用到次數上限就停，剩下的由排程送。
  return withSubrequests(() => retryComment(messageId));
}

async function retryComment(messageId: string): Promise<ActionState> {
  const text = t.comments.retryResult;
  if (!z.string().uuid().safeParse(messageId).success) return fail(text.not_found);
  const ctx = await requireContext();
  const db = adminDb();
  const { data, error } = await db.rpc("retry_comment", { p_workspace: ctx.workspace.id, p_message: messageId }).single();
  if (error) return fail(text.error);
  if (data.result !== "queued") return fail(text[data.result as "not_found" | "too_old" | "nothing"]);
  try {
    if (data.event_id) await processEvent(db, data.event_id);
    else await deliverQueued(db, data.contact_id);
  } catch (err) {
    // 已經重新排隊，排程會接著送。
    console.error("[comments] 重試沒有當下完成：", err instanceof Error ? err.message : err);
  }
  revalidatePath("/app/campaigns/comments");
  return done();
}
