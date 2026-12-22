"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireContext } from "@/lib/auth";
import { decryptSecret } from "@/lib/crypto";
import { unsubscribePage } from "@/lib/meta/oauth";
import { MAX_SIMULATED_CHANNELS } from "@/lib/plans";
import { adminDb } from "@/lib/supabase/admin";
import { done, fail, splitList, type ActionState } from "./types";

const simulated = z.object({
  platform: z.enum(["instagram", "facebook"]),
  name: z.string().trim().min(1, "請輸入帳號名稱").max(60, "名稱最多 60 字"),
});

export async function createSimulatedChannelAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = simulated.safeParse({ platform: formData.get("platform"), name: formData.get("name") });
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const ctx = await requireContext();

  const { count, error: countError } = await ctx.supabase
    .from("channels")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", ctx.workspace.id)
    .eq("mode", "simulated");
  if (countError || count === null) return fail("無法建立模擬帳號，請稍後再試。");
  if (count >= MAX_SIMULATED_CHANNELS) return fail(`模擬帳號最多 ${MAX_SIMULATED_CHANNELS} 個，請先移除不用的。`);

  const { error } = await adminDb().from("channels").insert({
    workspace_id: ctx.workspace.id,
    platform: parsed.data.platform,
    mode: "simulated",
    external_id: `sim_${randomUUID()}`,
    name: parsed.data.name,
    username: parsed.data.platform === "instagram" ? "demo_shop" : null,
  });
  if (error) return fail("無法建立模擬帳號，請稍後再試。");
  revalidatePath("/app", "layout");
  return done("已建立模擬帳號。");
}

export async function removeChannelAction(channelId: string): Promise<ActionState> {
  const ctx = await requireContext();
  // 先用登入者身分確認這個帳號屬於自己的工作區。
  const { data: channel } = await ctx.supabase
    .from("channels")
    .select("id, platform, mode, external_id")
    .eq("id", channelId)
    .eq("workspace_id", ctx.workspace.id)
    .maybeSingle();
  if (!channel) return fail("找不到這個帳號。");

  const db = adminDb();
  if (channel.mode === "live") {
    const { data: secret } = await db
      .from("channel_secrets")
      .select("access_token_enc, meta")
      .eq("channel_id", channel.id)
      .maybeSingle();
    const pageId =
      channel.platform === "facebook"
        ? channel.external_id
        : typeof secret?.meta === "object" && secret.meta !== null && !Array.isArray(secret.meta)
          ? (secret.meta.page_id as string | undefined)
          : undefined;
    // 同一個粉專可能還有另一個帳號（粉專本身或它的 Instagram）在使用，全部移除後才取消訂閱。
    if (secret && pageId) {
      const { count } = await db
        .from("channel_secrets")
        .select("channel_id", { count: "exact", head: true })
        .eq("meta->>page_id", pageId);
      if ((count ?? 0) <= 1) {
        try {
          await unsubscribePage(pageId, decryptSecret(secret.access_token_enc));
        } catch {
          // 取消訂閱失敗不影響移除；Meta 那邊之後送來的事件會因為找不到帳號而被略過。
        }
      }
    }
  }
  const { error } = await db.from("channels").delete().eq("id", channel.id).eq("workspace_id", ctx.workspace.id);
  if (error) return fail("無法移除帳號，請稍後再試。");
  revalidatePath("/app", "layout");
  return done("已移除帳號。");
}

const aiSettings = z.object({
  channelId: z.string().uuid(),
  enabled: z.boolean(),
  persona: z.string().trim().max(2000, "品牌語氣最多 2,000 字"),
  knowledge: z.string().trim().max(20000, "商家知識最多 20,000 字"),
  handoff: z.string().max(1000),
});

export async function saveAiSettingsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = aiSettings.safeParse({
    channelId: formData.get("channelId"),
    enabled: formData.get("enabled") === "on",
    persona: formData.get("persona") ?? "",
    knowledge: formData.get("knowledge") ?? "",
    handoff: formData.get("handoff") ?? "",
  });
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const ctx = await requireContext();
  const { data, error } = await ctx.supabase
    .from("channels")
    .update({
      ai_enabled: parsed.data.enabled,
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
