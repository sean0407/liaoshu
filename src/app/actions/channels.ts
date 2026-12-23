"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t } from "@/i18n/app";
import { flushErasedNow } from "@/lib/erased";
import { requireContext, type AppContext } from "@/lib/auth";
import { decryptSecret } from "@/lib/crypto";
import { unsubscribeAccount } from "@/lib/meta/oauth";
import { MAX_SIMULATED_CHANNELS } from "@/lib/plans";
import { adminDb } from "@/lib/db/client";
import { done, fail, splitList, type ActionState } from "./types";

const simulated = z.object({
  platform: z.enum(["instagram", "facebook", "line", "threads"]),
  name: z.string().trim().min(1, "請輸入帳號名稱").max(60, "名稱最多 60 字"),
});

/** 建立一個模擬帳號；沒成功時回傳原因 */
async function addSimulated(ctx: AppContext, platform: z.infer<typeof simulated>["platform"], name: string): Promise<string | null> {
  const { count, error: countError } = await ctx.db
    .from("channels")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", ctx.workspace.id)
    .eq("mode", "simulated");
  if (countError || count === null) return "無法建立模擬帳號，請稍後再試。";
  if (count >= MAX_SIMULATED_CHANNELS) return `模擬帳號最多 ${MAX_SIMULATED_CHANNELS} 個，請先移除不用的。`;

  const { error } = await adminDb().from("channels").insert({
    workspace_id: ctx.workspace.id,
    platform,
    mode: "simulated",
    external_id: `sim_${randomUUID()}`,
    name,
    username: platform === "instagram" ? "demo_shop" : null,
  });
  if (error) return "無法建立模擬帳號，請稍後再試。";
  return null;
}

export async function createSimulatedChannelAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = simulated.safeParse({ platform: formData.get("platform"), name: formData.get("name") });
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const ctx = await requireContext();

  const problem = await addSimulated(ctx, parsed.data.platform, parsed.data.name);
  if (problem) return fail(problem);
  revalidatePath("/app", "layout");
  return done("已建立模擬帳號。");
}

/** 還沒有帳號的人一鍵開始：已經有模擬的 Instagram 或 Facebook 就直接沿用 */
export async function createTryOutChannelAction(): Promise<ActionState> {
  const ctx = await requireContext();
  const { data, error } = await ctx.db.from("channels").select("id").eq("workspace_id", ctx.workspace.id).eq("mode", "simulated").in("platform", ["instagram", "facebook"]).limit(1);
  if (error) return fail("無法建立模擬帳號，請稍後再試。");
  if (data.length === 0) {
    const problem = await addSimulated(ctx, "instagram", t.tryOut.accountName(ctx.workspace.name.slice(0, 50)));
    if (problem) return fail(problem);
  }
  revalidatePath("/app", "layout");
  return done();
}

export async function removeChannelAction(channelId: string): Promise<ActionState> {
  const ctx = await requireContext();
  // 先用登入者身分確認這個帳號屬於自己的工作區。
  const { data: channel } = await ctx.db
    .from("channels")
    .select("id, platform, mode, external_id")
    .eq("id", channelId)
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();
  if (!channel) return fail("找不到這個帳號。");

  const db = adminDb();
  // LINE 和 Threads 沒有替單一帳號取消接收的功能；之後送來的事件會因為找不到帳號而被拒絕。
  if (channel.mode === "live" && (channel.platform === "instagram" || channel.platform === "facebook")) {
    const { data: secret } = await db.from("channel_secrets").select("access_token_enc").eq("channel_id", channel.id).maybeSingle();
    // 取消訂閱失敗不影響移除；Meta 那邊之後送來的事件會因為找不到帳號而被略過。
    if (secret) {
      try {
        await unsubscribeAccount(channel.external_id, decryptSecret(secret.access_token_enc));
      } catch {}
    }
  }
  const { error } = await db.from("channels").delete().eq("id", channel.id).eq("workspace_id", ctx.workspace.id);
  if (error) return fail("無法移除帳號，請稍後再試。");
  await flushErasedNow(db);
  revalidatePath("/app", "layout");
  return done("已移除帳號。");
}

const aiSettings = z.object({
  channelId: z.string().uuid(),
  mode: z.enum(["off", "draft", "auto"]),
  persona: z.string().trim().max(2000, "品牌語氣最多 2,000 字"),
  knowledge: z.string().trim().max(20000, "商家知識最多 20,000 字"),
  handoff: z.string().max(1000),
});

export async function saveAiSettingsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = aiSettings.safeParse({
    channelId: formData.get("channelId"),
    mode: formData.get("mode"),
    persona: formData.get("persona") ?? "",
    knowledge: formData.get("knowledge") ?? "",
    handoff: formData.get("handoff") ?? "",
  });
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const ctx = await requireContext();
  const { data, error } = await ctx.db
    .from("channels")
    .update({
      ai_enabled: parsed.data.mode !== "off",
      // 關掉時記得要先擬草稿：之後再打開不會直接自動送出
      ai_auto: parsed.data.mode === "auto",
      ai_persona: parsed.data.persona,
      ai_knowledge: parsed.data.knowledge,
      ai_handoff_keywords: splitList(parsed.data.handoff, 20),
    })
    .eq("id", parsed.data.channelId)
    .select("id");
  if (error || !data || data.length === 0) return fail("無法儲存設定，請稍後再試。");
  revalidatePath("/app/dm");
  return done("已儲存 AI 回覆設定。");
}

/** 一鍵暫停或恢復全部帳號的 AI */
export async function setAiPausedAction(paused: boolean): Promise<ActionState> {
  const ctx = await requireContext();
  const { data, error } = await ctx.db.from("workspaces").update({ ai_paused: paused === true }).eq("id", ctx.workspace.id).select("id");
  if (error || data.length === 0) return fail("無法更新，請稍後再試。");
  revalidatePath("/app", "layout");
  return done();
}

export async function deleteAnswerAction(id: string): Promise<ActionState> {
  if (!z.string().uuid().safeParse(id).success) return fail("找不到這則回答。");
  const ctx = await requireContext();
  const { error } = await ctx.db.from("ai_answers").delete().eq("id", id);
  if (error) return fail("無法刪除，請稍後再試。");
  revalidatePath("/app/dm");
  return done();
}
