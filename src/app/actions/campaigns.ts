"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireContext } from "@/lib/auth";
import { cleanKeywords } from "@/lib/engine/match";
import { adminDb } from "@/lib/supabase/admin";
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
    name: z.string().trim().min(1, "請輸入活動名稱").max(120, "名稱最多 120 字"),
    postScope: z.enum(["all", "specific"]),
    postIds: z.array(text(100)).max(100),
    matchMode: z.enum(["any", "contains_any", "contains_all", "exact"]),
    keywords: z.array(text(50)).max(50),
    excludeKeywords: z.array(text(50)).max(50),
    minMentions: z.number().int().min(0).max(5),
    publicReplyEnabled: z.boolean(),
    publicReplies: z.array(text(300)).max(10),
    flowId: z.string().uuid().nullable(),
    oncePerUser: z.boolean(),
    startsAt: optionalDate,
    endsAt: optionalDate,
  })
  .superRefine((v, ctx) => {
    if (v.postScope === "specific" && v.postIds.length === 0) {
      ctx.addIssue({ code: "custom", message: "選擇「指定貼文」時，請至少填一個貼文 ID。" });
    }
    if (v.matchMode !== "any" && cleanKeywords(v.keywords).length === 0) {
      ctx.addIssue({ code: "custom", message: "請至少填一個觸發關鍵字，或改成「任何留言都觸發」。" });
    }
    if (v.startsAt && v.endsAt && v.endsAt <= v.startsAt) {
      ctx.addIssue({ code: "custom", message: "結束時間要晚於開始時間。" });
    }
  });

export type CampaignInput = z.input<typeof campaignInput>;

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
    once_per_user: v.oncePerUser,
    starts_at: v.startsAt,
    ends_at: v.endsAt,
  };

  // 用登入者身分寫入：RLS 與複合外鍵會擋掉不屬於自己工作區的帳號與流程。
  const query = v.id
    ? ctx.supabase.from("campaigns").update(row).eq("id", v.id).select("id")
    : ctx.supabase.from("campaigns").insert({ ...row, workspace_id: ctx.workspace.id }).select("id");
  const { data, error } = await query;
  if (error || !data || data.length === 0) return fail("無法儲存活動，請確認社群帳號與流程是否還存在。");
  revalidatePath("/app/campaigns");
  return { ok: true, message: "已儲存活動。", id: data[0].id };
}

export async function setCampaignStatusAction(id: string, status: "active" | "paused"): Promise<ActionState> {
  if (!z.string().uuid().safeParse(id).success) return fail("找不到這個活動。");
  const ctx = await requireContext();
  const { data: campaign } = await ctx.supabase
    .from("campaigns")
    .select("id, status, match_mode, keywords, public_reply_enabled, public_replies, flow_id")
    .eq("id", id)
    .maybeSingle();
  if (!campaign) return fail("找不到這個活動。");

  if (status === "active") {
    const hasPublicReply = campaign.public_reply_enabled && campaign.public_replies.some((r) => r.trim());
    if (!hasPublicReply && !campaign.flow_id) {
      return fail("這個活動還沒有設定公開回覆或私訊流程，啟用後不會有任何回覆。");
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
    if (error) return fail("無法更新活動狀態，請稍後再試。");
    if (activated !== true) {
      return fail(`${ctx.plan.name}最多同時啟用 ${ctx.plan.activeCampaigns} 個活動。請先暫停其他活動，或升級方案。`);
    }
  } else {
    const { error } = await adminDb()
      .from("campaigns")
      .update({ status })
      .eq("id", campaign.id)
      .eq("workspace_id", ctx.workspace.id);
    if (error) return fail("無法更新活動狀態，請稍後再試。");
  }
  revalidatePath("/app/campaigns");
  return done(status === "active" ? "活動已啟用。" : "活動已暫停。");
}

export async function deleteCampaignAction(id: string): Promise<ActionState> {
  if (!z.string().uuid().safeParse(id).success) return fail("找不到這個活動。");
  const ctx = await requireContext();
  const { data, error } = await ctx.supabase.from("campaigns").delete().eq("id", id).select("id");
  if (error || !data || data.length === 0) return fail("無法刪除活動，請稍後再試。");
  revalidatePath("/app/campaigns");
  return done("已刪除活動。");
}
