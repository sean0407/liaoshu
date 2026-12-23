import "server-only";
import { appUrl } from "../app-url";
import { BRAND } from "../brand";
import type { Db } from "../db/client";
import { escapeHtml, mailReady, sendEmail } from "./send";

/** 寄給平台管理員，附上平台管理的連結。至少一位收到就算成功；一位都沒收到時丟出錯誤。 */
export async function mailAdmins(db: Db, { subject, body }: { subject: string; body: string }): Promise<void> {
  if (!mailReady()) return;
  const { data, error } = await db.rpc("platform_admin_emails");
  if (error) throw new Error(error.message);
  const url = `${appUrl()}/admin`;
  const mail = { fromName: BRAND.name, subject, text: `${body}\n\n${url}`, html: `<p>${escapeHtml(body)}</p><p><a href="${url}">${url}</a></p>` };
  const results = await Promise.allSettled(data.map((to) => sendEmail({ to, ...mail })));
  if (results.length > 0 && results.every((r) => r.status === "rejected")) throw new Error("每一位都沒寄成功");
}
