"use server";

import { headers } from "next/headers";
import { z } from "zod";
import type { FanErrorCode } from "@/i18n/fan";
import { sendEmail } from "@/lib/email/send";
import { confirmEntry, submitEntry, type ConfirmResult, type EntryResult } from "@/lib/pages/entries";
import { adminDb } from "@/lib/supabase/admin";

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
  // Vercel 會覆寫這個標頭，訪客改不了；本機沒有這個標頭。
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  if (ip === "unknown" && process.env.VERCEL) console.error("[pages] 拿不到訪客的網路位址，所有人會共用同一個次數上限");
  try {
    return await submitEntry(parsed.data, { db: adminDb(), send: sendEmail, ip });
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
