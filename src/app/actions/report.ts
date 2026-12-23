"use server";

import { after } from "next/server";
import { z } from "zod";
import { t } from "@/i18n/app";
import { appUrl } from "@/lib/app-url";
import { BRAND } from "@/lib/brand";
import { clientIp } from "@/lib/client-ip";
import { adminDb } from "@/lib/db/client";
import { escapeHtml, mailReady, sendEmail } from "@/lib/email/send";
import { acceptProof } from "@/lib/proof-of-work";
import { allow, ipBucket, limitKey } from "@/lib/rate-limit";

// 任何人都能檢舉活動頁。只存原因與說明，不問檢舉的人是誰。

const input = z.object({
  slug: z.string().regex(/^[a-z0-9]{6,40}$/),
  reason: z.enum(["fake", "scam", "illegal", "draw", "other"]),
  detail: z.string().trim().max(1000),
  proof: z.string().max(200),
});

export async function reportPageAction(raw: z.input<typeof input>): Promise<"done" | "busy" | "failed"> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return "failed";
  const { slug, reason, detail, proof } = parsed.data;
  try {
    const db = adminDb();
    if (!(await acceptProof(db, `report:${slug}`, proof))) return "failed";
    const source = ipBucket(await clientIp());
    if (!(await allow(db, limitKey("report", source), { window: 86400, max: 10 }))) return "busy";
    const { data, error } = await db.rpc("report_page", { p_slug: slug, p_reason: reason, p_detail: detail, p_reporter: limitKey("reporter", source) });
    if (error) throw new Error(error.message);
    if (data === "first") after(() => tellAdmins(slug, reason).catch((err: unknown) => console.error("[report] 通知沒寄出去：", err instanceof Error ? err.message : err)));
    return "done";
  } catch (err) {
    console.error("[report] 檢舉沒存成功：", err instanceof Error ? err.message : err);
    return "failed";
  }
}

async function tellAdmins(slug: string, reason: string) {
  if (!mailReady()) return;
  const db = adminDb();
  const [page, admins] = await Promise.all([db.from("activity_pages").select("title").eq("slug", slug).single(), db.rpc("platform_admin_emails")]);
  if (page.error ?? admins.error) throw new Error((page.error ?? admins.error)!.message);
  const { subject, body } = t.reports.mail(page.data.title, t.reports.reasons[reason]);
  const url = `${appUrl()}/admin`;
  for (const to of admins.data.slice(0, 3)) await sendEmail({ to, fromName: BRAND.name, subject, text: `${body}\n\n${url}`, html: `<p>${escapeHtml(body)}</p><p><a href="${url}">${url}</a></p>` });
}
