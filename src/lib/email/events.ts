import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { t } from "@/i18n/app";
import { BRAND } from "../brand";
import { appUrl } from "../app-url";
import type { Db } from "../db/client";
import { emailKey } from "../pages/types";
import { hasRoom } from "../subrequests";
import { escapeHtml, mailReady, sendEmail } from "./send";

// 寄信服務（Resend）回報的退信與檢舉。簽章格式是 Svix 的標準做法。

const TOLERANCE_S = 5 * 60;

export function verifyMailWebhook(raw: string, headers: Headers, secret: string, now = Date.now()): boolean {
  const [id, timestamp, signatures] = ["svix-id", "svix-timestamp", "svix-signature"].map((name) => headers.get(name));
  if (!id || !timestamp || !signatures || !(Math.abs(now / 1000 - Number(timestamp)) <= TOLERANCE_S)) return false;
  const expected = createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64")).update(`${id}.${timestamp}.${raw}`).digest();
  return signatures.split(" ").some((part) => {
    const [version, value = ""] = part.split(",");
    const given = Buffer.from(value, "base64");
    return version === "v1" && given.length === expected.length && timingSafeEqual(given, expected);
  });
}

const eventSchema = z.object({
  type: z.string(),
  created_at: z.string().refine((v) => !Number.isNaN(Date.parse(v))),
  data: z.object({
    to: z.array(z.string()).min(1),
    tags: z.record(z.string(), z.string()).optional(),
    bounce: z.object({ type: z.string().optional() }).optional(),
  }),
});
export type MailEvent = { event: "bounced" | "complained" | "suppressed"; to: string; at: string; broadcast: string | null; point: string | null };

/** 只看會影響能不能再寄的事件，其他回傳 null */
export function readMailEvent(body: unknown): MailEvent | null {
  const parsed = eventSchema.safeParse(body);
  if (!parsed.success) return null;
  const { type, created_at, data } = parsed.data;
  // 信箱滿了之類的暫時退信，寄信服務自己會再試
  const event = type === "email.bounced" && data.bounce?.type === "Permanent" ? "bounced" : type === "email.complained" ? "complained" : type === "email.suppressed" ? "suppressed" : null;
  if (!event) return null;
  const uuid = (value?: string) => z.string().uuid().safeParse(value).data ?? null;
  return { event, to: data.to[0].toLowerCase(), at: new Date(created_at).toISOString(), broadcast: uuid(data.tags?.broadcast), point: uuid(data.tags?.point) };
}

/** 停寄這個信箱；某個工作區的退信或檢舉太多時暫停它的電子報，並通知擁有者與平台管理員。 */
export async function handleMailEvent(db: Db, { event, to, at, broadcast, point }: MailEvent) {
  const { data: paused, error } = await db.rpc("record_email_event", { p_email_key: emailKey(to), p_event: event, p_at: at, p_broadcast: broadcast as string, p_point: point as string });
  if (error) throw new Error(`無法記錄退信：${error.message}`);
  if (paused) await notifyPaused(db, paused);
}

/** 一次通知最多寄給幾位（擁有者優先），每位一次連線；要小於一次執行的連線上限，不然永遠寄不出去 */
const MAX_NOTIFIED = 30;

/** 排程用：上次沒寄成功的暫停通知再寄一次。先寄最近的，一直寄不出去的舊通知才不會把名額占滿。 */
export async function retryPauseNotices(db: Db): Promise<number> {
  if (!mailReady()) return 0;
  const { data, error } = await db.from("email_pauses").select("workspace_id").is("released_at", null).is("notified_at", null).order("paused_at", { ascending: false }).limit(3);
  if (error) throw new Error(`無法讀取暫停中的工作區：${error.message}`);
  for (const row of data) if (hasRoom(3)) await notifyPaused(db, row.workspace_id);
  return data.length;
}

async function notifyPaused(db: Db, workspaceId: string) {
  try {
    if (!mailReady()) return;
    const [pause, owners, admins] = await Promise.all([
      db.from("email_pauses").select("reason, workspaces (name)").eq("workspace_id", workspaceId).single(),
      db.rpc("workspace_owner_emails", { p_workspace: workspaceId }),
      db.rpc("platform_admin_emails"),
    ]);
    const error = pause.error ?? owners.error ?? admins.error;
    if (error) throw new Error(error.message);
    const toOwners = (owners.data ?? []).slice(0, MAX_NOTIFIED);
    const toAdmins = (admins.data ?? []).slice(0, MAX_NOTIFIED - toOwners.length);
    // 每位收件人一次連線，再加記錄一次；這次執行不夠用就留給下一次，不要寄到一半被中斷
    if (!hasRoom(toOwners.length + toAdmins.length + 1)) return;
    const complained = pause.data!.reason === "complained";
    const mail = (text: { subject: string; body: string }, path: string) => {
      const link = `${appUrl()}${path}`;
      return { fromName: BRAND.name, subject: text.subject, text: `${text.body}\n\n${link}`, html: `<p>${escapeHtml(text.body)}</p><p><a href="${link}">${link}</a></p>` };
    };
    const results = await Promise.allSettled([
      ...toOwners.map((address) => sendEmail({ to: address, ...mail(t.broadcasts.pausedMail(complained), "/app/broadcasts") })),
      ...toAdmins.map((address) => sendEmail({ to: address, ...mail(t.ops.emailPaused(pause.data!.workspaces.name, complained), "/admin") })),
    ]);
    for (const r of results) if (r.status === "rejected") console.error("[email] 暫停通知沒寄出去：", r.reason instanceof Error ? r.reason.message : r.reason);
    // 有一位收到就算通知過了，不重複寄給已經收到的人
    if (results.some((r) => r.status === "fulfilled")) await db.from("email_pauses").update({ notified_at: new Date().toISOString() }).eq("workspace_id", workspaceId);
  } catch (err) {
    console.error("[email] 暫停通知沒寄出去，排程會再試：", err instanceof Error ? err.message : err);
  }
}
