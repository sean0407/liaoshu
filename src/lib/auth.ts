import "server-only";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { getPlan, type Plan } from "./plans";
import { adminDb } from "./supabase/admin";
import { createClient } from "./supabase/server";

// 資料存取的入口：所有頁面與伺服器動作都從這裡取得「目前是誰、在哪個工作區」。

export const getSession = cache(async () => {
  // 後台內容全部依登入者而定，一律在請求當下產生（不放進預先渲染的外框）。
  await connection();
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return { supabase, user: data.user };
});

export type AppContext = {
  supabase: Awaited<ReturnType<typeof createClient>>;
  user: { id: string; email: string };
  workspace: { id: string; name: string; plan: string };
  plan: Plan;
  role: string;
};

/** 需要登入且已有工作區；否則導去登入或建立工作區 */
export const requireContext = cache(async (): Promise<AppContext> => {
  const { supabase, user } = await getSession();
  if (!user) redirect("/login");

  const { data } = await supabase
    .from("workspace_members")
    .select("role, workspaces (id, name, plan)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  const workspace = data?.workspaces;
  if (!data || !workspace) redirect("/onboarding");

  return {
    supabase,
    user: { id: user.id, email: user.email ?? "" },
    workspace: { id: workspace.id, name: workspace.name, plan: workspace.plan },
    plan: getPlan(workspace.plan),
    role: data.role,
  };
});

/** 平台管理員才能進 /admin */
export const requirePlatformAdmin = cache(async () => {
  const { user } = await getSession();
  if (!user) redirect("/login");
  const db = adminDb();
  const { data } = await db.from("platform_admins").select("user_id").eq("user_id", user.id).maybeSingle();
  if (!data) redirect("/app");
  return { user, db };
});

export async function isPlatformAdmin(userId: string): Promise<boolean> {
  const { data } = await adminDb().from("platform_admins").select("user_id").eq("user_id", userId).maybeSingle();
  return Boolean(data);
}
