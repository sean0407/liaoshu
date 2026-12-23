"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { t } from "@/i18n/app";
import { requirePlatformAdmin } from "@/lib/auth";
import { adminSearchCookie } from "@/lib/session-cookie";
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

/** 搜尋客戶。關鍵字存在 cookie，信箱才不會留在網址、瀏覽紀錄與伺服器日誌 */
export async function searchWorkspacesAction(form: FormData) {
  await requirePlatformAdmin();
  const q = form.get("clear") ? "" : String(form.get("q") ?? "");
  await adminSearchCookie.write(q.trim().slice(0, 100));
  redirect("/admin");
}

export type Moderation = "block" | "unblock" | "dismiss" | "suspend" | "restore";

/** 處理檢舉與濫用的帳號：停用活動、停用或恢復整個工作區，或是判定沒有問題 */
export async function moderateAction(kind: Moderation, id: string): Promise<ActionState> {
  const parsed = z.object({ kind: z.enum(["block", "unblock", "dismiss", "suspend", "restore"]), id: z.string().uuid() }).safeParse({ kind, id });
  if (!parsed.success) return fail("資料格式不正確。");
  const { db } = await requirePlatformAdmin();
  const { error } = await {
    block: () => db.rpc("set_page_blocked", { p_page: id, p_blocked: true }),
    unblock: () => db.rpc("set_page_blocked", { p_page: id, p_blocked: false }),
    dismiss: () => db.rpc("set_page_blocked", { p_page: id, p_blocked: false }),
    suspend: () => db.rpc("set_suspended", { p_workspace: id, p_reason: "由平台停用" }),
    // 產生的型別把參數標成必填，實際上 null 代表恢復
    restore: () => db.rpc("set_suspended", { p_workspace: id, p_reason: null as unknown as string }),
  }[parsed.data.kind]();
  if (error) {
    console.error("[admin] 沒有處理成功：", error.message);
    return fail(t.reports.failed);
  }
  revalidatePath("/admin");
  return done(t.reports.done);
}
