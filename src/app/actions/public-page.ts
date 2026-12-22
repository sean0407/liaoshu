"use server";

import { z } from "zod";
import type { FanErrorCode } from "@/i18n/fan";
import { clientIp } from "@/lib/client-ip";
import { sendEmail } from "@/lib/email/send";
import { confirmEntry, submitEntry, type ConfirmResult, type EntryResult } from "@/lib/pages/entries";
import { adminDb } from "@/lib/db/client";

// 粉絲在公開活動頁上的動作。任何人都能呼叫，所以只收固定格式，錯誤也只回代碼。

const entryInput = z.object({
  slug: z.string().max(40),
  revision: z.string().max(40),
  picks: z.array(z.number().int().min(0).max(20)).max(10),
  email: z.string().max(300),
  consent: z.boolean(),
  website: z.string().max(200),
});

const unavailable: { ok: false; error: FanErrorCode } = { ok: false, error: "unavailable" };

export async function submitEntryAction(input: z.input<typeof entryInput>): Promise<EntryResult> {
  const parsed = entryInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "email" };
  try {
    return await submitEntry(parsed.data, { db: adminDb(), send: sendEmail, ip: await clientIp() });
  } catch (err) {
    console.error("[pages] 送出失敗：", err instanceof Error ? err.message : err);
    return { ok: false, error: "failed" };
  }
}

export async function confirmEntryAction(slug: string, token: string): Promise<ConfirmResult> {
  if (typeof slug !== "string" || typeof token !== "string") return { ok: false, error: "link" };
  try {
    return await confirmEntry({ slug, token }, adminDb());
  } catch (err) {
    console.error("[pages] 驗證失敗：", err instanceof Error ? err.message : err);
    return unavailable;
  }
}
