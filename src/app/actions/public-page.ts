"use server";

import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { FanErrorCode } from "@/i18n/fan";
import { clientIp } from "@/lib/client-ip";
import { sendEmail } from "@/lib/email/send";
import { confirmEntry, submitEntry, type ConfirmResult, type EntryResult } from "@/lib/pages/entries";
import { adminDb } from "@/lib/db/client";
import { startLineEntry, type LineEntryResult } from "@/lib/pages/line-entry";
import { claimByRef, claimLink, linkedFrom, type Linked } from "@/lib/pages/contact-link";
import { acceptProof } from "@/lib/proof-of-work";
import { entryCookie, fromCookie } from "@/lib/session-cookie";

// 粉絲在公開活動頁上的動作。任何人都能呼叫，所以只收固定格式，錯誤也只回代碼。

const entryInput = z.object({
  slug: z.string().regex(/^[a-z0-9]{6,40}$/),
  revision: z.string().max(40),
  picks: z.array(z.number().int().min(0).max(20)).max(10),
  email: z.string().max(300),
  consent: z.boolean(),
  website: z.string().max(200),
  from: z.string().max(40).optional(),
  /** 防機器人題目的答案 */
  proof: z.string().max(200),
});

const unavailable: { ok: false; error: FanErrorCode } = { ok: false, error: "unavailable" };

export async function submitEntryAction(input: z.input<typeof entryInput>): Promise<EntryResult> {
  const parsed = entryInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "email" };
  try {
    // 用這個分頁領到的那一個，不是瀏覽器最後領的：同時開兩個私訊連結時才不會接錯人。
    const { from, proof, ...entry } = parsed.data;
    if (!(await acceptProof(adminDb(), `entry:${entry.slug}`, proof))) return { ok: false, error: "failed" };
    const claim = from ? claimByRef(await fromCookie.read(), from) : undefined;
    const browser = (await entryCookie.read()) ?? randomBytes(32).toString("base64url");
    await entryCookie.write(entry.slug, browser);
    return await submitEntry({ ...entry, claim, browser }, { db: adminDb(), send: sendEmail, ip: await clientIp() });
  } catch (err) {
    console.error("[pages] 送出失敗：", err instanceof Error ? err.message : err);
    return { ok: false, error: "failed" };
  }
}

const lineInput = entryInput.pick({ slug: true, revision: true, picks: true, from: true, proof: true });

export async function startLineEntryAction(input: z.input<typeof lineInput>): Promise<LineEntryResult> {
  const parsed = lineInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "stale" };
  try {
    const { from, proof, ...entry } = parsed.data;
    if (!(await acceptProof(adminDb(), `entry:${entry.slug}`, proof))) return { ok: false, error: "failed" };
    const claim = from ? claimByRef(await fromCookie.read(), from) : undefined;
    return await startLineEntry({ ...entry, claim }, { db: adminDb(), ip: await clientIp() });
  } catch (err) {
    console.error("[pages] 無法用 LINE 參加：", err instanceof Error ? err.message : err);
    return { ok: false, error: "failed" };
  }
}

export async function confirmEntryAction(slug: string, token: string): Promise<ConfirmResult> {
  if (typeof slug !== "string" || typeof token !== "string") return { ok: false, error: "link" };
  try {
    return await confirmEntry({ slug, token }, adminDb(), await entryCookie.read());
  } catch (err) {
    console.error("[pages] 驗證失敗：", err instanceof Error ? err.message : err);
    return unavailable;
  }
}

/** 從留言後的私訊打開活動頁：領走網址上的一次性代碼。領不到也沒關係，照樣能參加。 */
export async function claimLinkAction(slug: string, token: string): Promise<Linked | null> {
  if (typeof slug !== "string" || typeof token !== "string") return null;
  try {
    const claimed = await claimLink(adminDb(), slug, token);
    if (!claimed) return null;
    await fromCookie.add(slug, claimed.claim);
    return (await linkedFrom(adminDb(), slug, claimed.claim)) ?? null;
  } catch (err) {
    console.error("[pages] 無法領取連結：", err instanceof Error ? err.message : err);
    return null;
  }
}
