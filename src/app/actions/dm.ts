"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireContext } from "@/lib/auth";
import { cleanKeywords } from "@/lib/engine/match";
import { done, fail, splitList, type ActionState } from "./types";

const ruleInput = z.object({
  channelId: z.string().uuid("請選擇社群帳號"),
  name: z.string().trim().min(1, "請輸入規則名稱").max(120, "名稱最多 120 字"),
  matchMode: z.enum(["contains_any", "exact"]),
  keywords: z.string().max(2000),
  flowId: z.string().uuid("請選擇要執行的流程"),
});

export async function createDmRuleAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = ruleInput.safeParse({
    channelId: formData.get("channelId"),
    name: formData.get("name"),
    matchMode: formData.get("matchMode"),
    keywords: formData.get("keywords") ?? "",
    flowId: formData.get("flowId"),
  });
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const keywords = splitList(parsed.data.keywords).filter((k) => k.length <= 50);
  if (cleanKeywords(keywords).length === 0) return fail("請至少填一個關鍵字。");

  const ctx = await requireContext();
  const { error } = await ctx.supabase.from("dm_rules").insert({
    workspace_id: ctx.workspace.id,
    channel_id: parsed.data.channelId,
    name: parsed.data.name,
    match_mode: parsed.data.matchMode,
    keywords,
    flow_id: parsed.data.flowId,
  });
  if (error) return fail("無法新增規則，請確認社群帳號與流程是否還存在。");
  revalidatePath("/app/dm");
  return done("已新增私訊規則。");
}

export async function setDmRuleStatusAction(id: string, status: "active" | "paused"): Promise<ActionState> {
  if (!z.string().uuid().safeParse(id).success) return fail("找不到這條規則。");
  const ctx = await requireContext();
  const { data, error } = await ctx.supabase.from("dm_rules").update({ status }).eq("id", id).select("id");
  if (error || !data || data.length === 0) return fail("無法更新規則，請稍後再試。");
  revalidatePath("/app/dm");
  return done();
}

export async function deleteDmRuleAction(id: string): Promise<ActionState> {
  if (!z.string().uuid().safeParse(id).success) return fail("找不到這條規則。");
  const ctx = await requireContext();
  const { data, error } = await ctx.supabase.from("dm_rules").delete().eq("id", id).select("id");
  if (error || !data || data.length === 0) return fail("無法刪除規則，請稍後再試。");
  revalidatePath("/app/dm");
  return done("已刪除規則。");
}
