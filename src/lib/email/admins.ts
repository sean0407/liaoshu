import "server-only";
import { appUrl } from "../app-url";
import { BRAND } from "../brand";
import type { Db } from "../db/client";
import { escapeHtml, mailReady, sendEmail } from "./send";

/** 寄給平台管理員，附上平台管理的連結。回傳寄給幾位；有管理員但一位都沒寄成功時丟出錯誤。 */
export async function mailAdmins(db: Db, { subject, body }: { subject: string; body: string }): Promise<number> {
  if (!mailReady()) return 0;
  const { data, error } = await db.rpc("platform_admin_emails");
  if (error) throw new Error(error.message);
  const url = `${appUrl()}/admin`;
  const mail = { fromName: BRAND.name, subject, text: `${body}\n\n${url}`, html: `<p>${escapeHtml(body)}</p><p><a href="${url}">${url}</a></p>` };
  const results = await Promise.allSettled(data.map((to) => sendEmail({ to, ...mail })));
  if (results.length > 0 && results.every((r) => r.status === "rejected")) throw new Error("每一位都沒寄成功");
  return results.filter((r) => r.status === "fulfilled").length;
}
