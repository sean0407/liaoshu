"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireContext } from "@/lib/auth";
import type { Json } from "@/lib/database.types";
import { FLOW_TEMPLATES } from "@/lib/flow/templates";
import { EMPTY_FLOW, flowDefinitionSchema } from "@/lib/flow/types";
import { done, fail, type ActionState } from "./types";

export async function createFlowAction(formData: FormData): Promise<void> {
  const ctx = await requireContext();
  const template = FLOW_TEMPLATES.find((t) => t.id === formData.get("template"));
  const { data, error } = await ctx.supabase
    .from("flows")
    .insert({
      workspace_id: ctx.workspace.id,
      name: template ? template.name : "未命名流程",
      definition: (template ? template.definition : EMPTY_FLOW) as unknown as NonNullable<Json>,
    })
    .select("id")
    .single();
  if (error || !data) redirect("/app/flows?error=create");
  revalidatePath("/app/flows");
  redirect(`/app/flows/${data.id}`);
}

const saveInput = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1, "請輸入流程名稱").max(120, "名稱最多 120 字"),
});

export async function saveFlowAction(id: string, name: string, definition: unknown): Promise<ActionState> {
  const head = saveInput.safeParse({ id, name });
  if (!head.success) return fail(head.error.issues[0].message);
  const parsed = flowDefinitionSchema.safeParse(definition);
  if (!parsed.success) return fail(parsed.error.issues[0].message);

  const ctx = await requireContext();
  const { data, error } = await ctx.supabase
    .from("flows")
    .update({ name: head.data.name, definition: parsed.data as unknown as NonNullable<Json> })
    .eq("id", head.data.id)
    .select("id");
  if (error || !data || data.length === 0) return fail("無法儲存流程，請稍後再試。");
  revalidatePath("/app/flows");
  return done("已儲存流程。");
}

export async function deleteFlowAction(id: string): Promise<ActionState> {
  if (!z.string().uuid().safeParse(id).success) return fail("找不到這個流程。");
  const ctx = await requireContext();
  const { data, error } = await ctx.supabase.from("flows").delete().eq("id", id).select("id");
  if (error) {
    // 外鍵限制：還有活動或私訊規則在用
    if (error.code === "23503") return fail("還有活動或私訊規則正在使用這個流程，請先改用其他流程。");
    return fail("無法刪除流程，請稍後再試。");
  }
  if (!data || data.length === 0) return fail("找不到這個流程。");
  revalidatePath("/app/flows");
  return done("已刪除流程。");
}
