import "server-only";
import { t } from "@/i18n/app";
import { appUrl } from "./app-url";
import { BRAND } from "./brand";
import type { Db } from "./db/client";
import { escapeHtml, mailReady, sendEmail } from "./email/send";
import { getPlan, monthKey, PLANS, withinLimit } from "./plans";
import { hasRoom } from "./subrequests";

// 免費額度：活動登記與粉絲人數的剩餘空間，以及用完時通知擁有者。
// 用完只會暫停，不會扣款；已經寄出去的確認信照樣有效。

export async function pageRoom(db: Db, workspaceId: string, now = new Date()): Promise<{ entries: number; fans: number }> {
  const { data, error } = await db.rpc("page_room", { p_workspace: workspaceId, p_month: monthKey(now) }).single();
  if (error) throw new Error(`無法讀取額度：${error.message}`);
  return data;
}

/** 這個工作區現在還能不能收新的登記 */
export async function hasEntryRoom(db: Db, workspace: { id: string; plan: string }, now = new Date()): Promise<boolean> {
  const plan = getPlan(workspace.plan);
  if (plan.monthlyEntries === null && plan.fans === null) return true;
  const used = await pageRoom(db, workspace.id, now);
  return withinLimit(plan.monthlyEntries, used.entries) && withinLimit(plan.fans, used.fans);
}

/** 認領 1 次，加上最多 3 筆、每筆寄 2 封與寫回 1 次 */
const NOTICE_COST = 10;

/** 排程用：額度用完的，每個月每一項寄一封信給擁有者 */
export async function notifyLimits(db: Db, now = new Date()): Promise<number> {
  if (!mailReady() || !hasRoom(NOTICE_COST)) return 0;
  const month = monthKey(now);
  const limits = Object.fromEntries(
    Object.values(PLANS).map((plan) => [plan.id, { entry: plan.monthlyEntries, fans: plan.fans, trigger_live: plan.monthlyTriggers, ai_live: plan.monthlyAiReplies }]),
  );
  const { data, error } = await db.rpc("claim_limit_notices", { p_month: month, p_limits: limits });
  if (error) throw new Error(`無法檢查額度通知：${error.message}`);
  let sent = 0;
  for (const { workspace_id, kind, owners } of data) {
    const { subject, body } = t.limits.mail(kind as keyof typeof t.limits.what);
    const url = `${appUrl()}/app/settings/plan`;
    const results = await Promise.allSettled(
      owners.slice(0, 2).map((to) => sendEmail({ to, fromName: BRAND.name, subject, text: `${body}\n\n${url}`, html: `<p>${escapeHtml(body)}</p><p><a href="${url}">${t.limits.see}</a></p>` })),
    );
    if (results.some((r) => r.status === "fulfilled")) sent += 1;
    else {
      console.error("[limits] 額度通知沒寄出去，下次再試");
      await db.from("limit_notices").delete().eq("workspace_id", workspace_id).eq("month", month).eq("kind", kind);
    }
  }
  return sent;
}
