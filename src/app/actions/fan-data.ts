"use server";

import { after } from "next/server";
import { z } from "zod";
import { clientIp } from "@/lib/client-ip";
import { adminDb } from "@/lib/db/client";
import { sendEmail } from "@/lib/email/send";
import { changeFanData, loadFanData, requestFanLink, type FanChangeResult, type FanRecord } from "@/lib/fan-data";
import { PAGE_LOCALES } from "@/lib/pages/types";

// 粉絲自己管理資料。任何人都能呼叫，身分只看連結裡的代碼。

const log = (err: unknown) => console.error("[fan-data]", err instanceof Error ? err.message : err);

export async function requestFanLinkAction(email: string, locale: string): Promise<{ ok: true; email: string } | { ok: false; error: "invalid" | "tooMany" | "failed" }> {
  const input = z.object({ email: z.string().max(300), locale: z.enum(PAGE_LOCALES) }).safeParse({ email, locale });
  if (!input.success) return { ok: false, error: "invalid" };
  try {
    const result = await requestFanLink(input.data.email, input.data.locale, { db: adminDb(), send: sendEmail, ip: await clientIp() });
    if (!result.ok) return result;
    after(() => result.deliver().catch(log));
    return { ok: true, email: result.email };
  } catch (err) {
    log(err);
    return { ok: false, error: "failed" };
  }
}

export async function loadFanDataAction(token: string): Promise<{ ok: true; records: FanRecord[] } | { ok: false; error: "expired" | "failed" }> {
  if (typeof token !== "string") return { ok: false, error: "expired" };
  try {
    const records = await loadFanData(adminDb(), token);
    return records ? { ok: true, records } : { ok: false, error: "expired" };
  } catch (err) {
    log(err);
    return { ok: false, error: "failed" };
  }
}

const changeInput = z.object({
  token: z.string().max(2000),
  workspace: z.uuid(),
  change: z.discriminatedUnion("kind", [z.object({ kind: z.literal("stop") }), z.object({ kind: z.literal("rename"), name: z.string().max(80) }), z.object({ kind: z.literal("erase") })]),
});

export async function changeFanDataAction(input: z.input<typeof changeInput>): Promise<FanChangeResult | "failed"> {
  const parsed = changeInput.safeParse(input);
  if (!parsed.success) return "failed";
  try {
    return await changeFanData(adminDb(), parsed.data.token, parsed.data.workspace, parsed.data.change);
  } catch (err) {
    log(err);
    return "failed";
  }
}
