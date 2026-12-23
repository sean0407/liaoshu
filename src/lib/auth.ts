import "server-only";
import { redirect } from "next/navigation";
import { after, connection } from "next/server";
import { cache } from "react";
import { getPlan, type Plan } from "./plans";
import { adminDb, userDb, type Db } from "./db/client";
import { readSession } from "./accounts";
import { sessionCookie } from "./session-cookie";

// 資料存取的入口：所有頁面與伺服器動作都從這裡取得「目前是誰、在哪個工作區」。

export const getSession = cache(async () => {
  // 後台內容全部依登入者而定，一律在請求當下產生。
  await connection();
  return readSession(await sessionCookie.read(), adminDb());
});

/** 沒登入就導去登入頁 */
export const requireUser = cache(async () => {
  const user = await getSession();
  if (!user) redirect("/login");
  return { user, db: userDb(user.id) };
});

export type AppContext = {
  /** 受 RLS 限制在自己工作區的連線 */
  db: Db;
  user: { id: string; email: string };
  workspace: { id: string; name: string; plan: string };
  plan: Plan;
  role: string;
};

const HOUR = 3_600_000;

/** 記下客戶最近一次打開後台的時間，給平台管理看誰還在用。一小時最多寫一次，回應送出後才寫。 */
export function noteUse(workspace: { id: string; last_used_at: string }) {
  if (Date.now() - Date.parse(workspace.last_used_at) < HOUR) return;
  after(async () => {
    const { error } = await adminDb().from("workspaces").update({ last_used_at: new Date().toISOString() }).eq("id", workspace.id);
    if (error) console.error("[auth] 最近使用時間沒記到：", error.message);
  });
}

/** 取好名字了沒。讀不到時當作有，由下一頁的 requireContext 說明讀取失敗，不會叫人重新建立 */
export async function hasWorkspace(): Promise<boolean> {
  const { user, db } = await requireUser();
  const { data, error } = await db.from("workspace_members").select("role").eq("user_id", user.id).limit(1).maybeSingle();
  return Boolean(data || error);
}

/** 需要登入且已有工作區；否則導去登入或建立工作區 */
export const requireContext = cache(async (): Promise<AppContext> => {
  const { user, db } = await requireUser();

  const { data, error } = await db
    .from("workspace_members")
    .select("role, workspaces (id, name, plan, suspended_at, last_used_at)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  // 讀不到不能當成「還沒有工作區」，否則會被帶去重新建立。
  if (error) throw new Error(`無法讀取工作區：${error.message}`);
  const workspace = data?.workspaces;
  if (!data || !workspace) redirect("/onboarding");
  // 頁面和每個動作都經過這裡，停用的帳號什麼都做不了
  if (workspace.suspended_at) redirect("/suspended");
  noteUse(workspace);

  return {
    db,
    user: { id: user.id, email: user.email },
    workspace: { id: workspace.id, name: workspace.name, plan: workspace.plan },
    plan: getPlan(workspace.plan),
    role: data.role,
  };
});

/** 平台管理員才能進 /admin，而且要先開啟兩步驟驗證 */
export const requirePlatformAdmin = cache(async () => {
  const { user } = await requireUser();
  const db = adminDb();
  const { data } = await db.rpc("platform_admin_state", { p_user: user.id });
  if (data === "two_step") redirect("/app/settings#two-step");
  if (data !== "ok") redirect("/app");
  return { user, db };
});

export async function isPlatformAdmin(userId: string): Promise<boolean> {
  const { data } = await adminDb().from("platform_admins").select("user_id").eq("user_id", userId).maybeSingle();
  return Boolean(data);
}
