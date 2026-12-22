"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePlatformAdmin } from "@/lib/auth";
import { done, fail, type ActionState } from "./types";

const input = z.object({ workspaceId: z.string().uuid(), plan: z.enum(["free", "starter", "pro", "business"]) });

/** 平台管理員調整某個工作區的方案（尚未串接金流前，用這個手動開通） */
export async function setWorkspacePlanAction(workspaceId: string, plan: string): Promise<ActionState> {
  const parsed = input.safeParse({ workspaceId, plan });
  if (!parsed.success) return fail("資料格式不正確。");
  const { db } = await requirePlatformAdmin();
  const { error } = await db.from("workspaces").update({ plan: parsed.data.plan }).eq("id", parsed.data.workspaceId);
  if (error) return fail("無法更新方案。");
  revalidatePath("/admin");
  return done("已更新方案。");
}

/** 確認名單來源沒問題後，恢復某個工作區的電子報。之前的退信與檢舉不再計入。 */
export async function releaseEmailAction(workspaceId: string): Promise<ActionState> {
  const parsed = z.string().uuid().safeParse(workspaceId);
  if (!parsed.success) return fail("資料格式不正確。");
  const { db } = await requirePlatformAdmin();
  const { error } = await db.from("email_pauses").update({ released_at: new Date().toISOString() }).eq("workspace_id", parsed.data).is("released_at", null);
  if (error) return fail("無法恢復，請再試一次。");
  revalidatePath("/admin");
  return done("已恢復寄送。");
}
