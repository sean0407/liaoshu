import "server-only";
import { z } from "zod";
import { fanText } from "@/i18n/fan";
import { appUrl } from "./app-url";
import { BRAND } from "./brand";
import { decryptSecret, encryptSecret } from "./crypto";
import { flushErasedNow } from "./erased";
import type { Db } from "./db/client";
import { escapeHtml, type Email, type SendEmail } from "./email/send";
import type { OutMessage } from "./flow/runner";
import { entryEmail } from "./pages/entries";
import { emailKey, type PageLocale } from "./pages/types";
import type { Platform } from "./platforms";
import { ipBucket, limitKey, takeAll } from "./rate-limit";

// 粉絲自己查看、更正、停止聯絡與刪除資料。沒有帳號密碼：從自己的信箱或自己的對話拿到連結，就是本人。

const LINK_MS = 60 * 60_000;
const proofSchema = z.object({ fan: z.union([z.object({ email: z.string() }), z.object({ contact: z.uuid() })]), until: z.number() });
type Proof = z.infer<typeof proofSchema>["fan"];

/** 代碼放在 # 後面，不會進伺服器紀錄，也不會隨著點出去的連結外流 */
export function fanLink(fan: Proof, now = new Date()): string {
  const token = Buffer.from(encryptSecret(JSON.stringify({ fan, until: now.getTime() + LINK_MS }))).toString("base64url");
  return `${appUrl()}/me#${token}`;
}

/** 過期或不是我們發的就回傳 null */
export function readFanToken(token: string, now = new Date()): { p_email_key: string; p_contact: string } | null {
  if (!/^[A-Za-z0-9_-]{40,2000}$/.test(token)) return null;
  try {
    const proof = proofSchema.parse(JSON.parse(decryptSecret(Buffer.from(token, "base64url").toString("utf8"))));
    if (proof.until <= now.getTime()) return null;
    // 資料庫函式把空值當成「沒有用這種方式證明」
    const none = null as unknown as string;
    return "email" in proof.fan ? { p_email_key: proof.fan.email, p_contact: none } : { p_email_key: none, p_contact: proof.fan.contact };
  } catch {
    return null;
  }
}

// ───────── 拿連結 ─────────

/** 粉絲在對話裡要自己的資料。整句就是這個意思才算，避免把一般聊天誤認。 */
export const asksForMyData = (text: string) => /^(我要|我想|想要|請)?(查看|看|查|刪除|刪掉|更正)?我的(個人)?資料$|^((see|show|delete|get) )?my data$/i.test(text.normalize("NFKC").replace(/[\s。.!！?？~～「」"“”]+/g, " ").trim());

export function myDataReply(contactId: string, locale: PageLocale, now?: Date): OutMessage {
  const { dm } = fanText(locale).mine;
  return { text: dm.body, buttons: [{ type: "url", title: dm.button, url: fanLink({ contact: contactId }, now) }], quickReplies: [] };
}

export type LinkRequest = { ok: true; email: string; /** 回應送出後才查資料與寄信，看不出這個信箱有沒有參加過 */ deliver: () => Promise<void> } | { ok: false; error: "invalid" | "tooMany" };

export async function requestFanLink(input: string, locale: PageLocale, { db, send, ip }: { db: Db; send: SendEmail; ip: string }): Promise<LinkRequest> {
  const email = entryEmail(input);
  if (!email) return { ok: false, error: "invalid" };
  const key = emailKey(email);
  const quota = await takeAll(db, [
    { name: "ip", key: limitKey("me-ip", ipBucket(ip)), limit: { window: 600, max: 20 } },
    { name: "email", key: limitKey("me-email", key), limit: { window: 3600, max: 3 } },
    { name: "email", key: limitKey("me-email-day", key), limit: { window: 86400, max: 6 } },
  ]);
  if (quota.over) return { ok: false, error: "tooMany" };
  return {
    ok: true,
    email,
    async deliver() {
      const known = await db.from("contact_points").select("value").eq("kind", "email").eq("value_key", key).limit(1);
      const waiting = known.data?.length ? null : await db.from("page_entries").select("email").eq("email_key", key).limit(1);
      const error = known.error ?? waiting?.error;
      if (error) throw new Error(`無法查詢信箱：${error.message}`);
      // 寄到當初留下的那個寫法，不寄到剛剛輸入的
      const to = known.data?.[0]?.value ?? waiting?.data?.[0]?.email;
      if (to) await send(linkEmail(to, fanLink({ email: key }), locale));
    },
  };
}

function linkEmail(to: string, link: string, locale: PageLocale): Email {
  const { mine, mail } = fanText(locale);
  const text = mine.mail;
  return {
    to,
    fromName: BRAND.name,
    subject: text.subject,
    html: `<!doctype html>
<html lang="${locale === "en" ? "en" : "zh-Hant"}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
  <body style="margin:0;padding:24px 16px;background:#f3f7ee;font-family:-apple-system,'PingFang TC','Noto Sans TC',sans-serif;color:#1c2b21;">
    <div style="max-width:440px;margin:0 auto;background:#ffffff;border-radius:16px;padding:28px 24px;">
      <p style="margin:0 0 12px;line-height:1.7;">${escapeHtml(mail.hello)}</p>
      <p style="margin:0 0 22px;line-height:1.7;">${escapeHtml(text.body)}</p>
      <p style="margin:0 0 24px;"><a href="${escapeHtml(link)}" style="display:inline-block;background:#1f7a4d;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600;">${escapeHtml(text.button)}</a></p>
      <p style="margin:0;font-size:13px;line-height:1.7;color:#55655a;">${escapeHtml(text.footer)}</p>
    </div>
  </body>
</html>`,
    text: `${mail.hello}\n\n${text.body}\n\n${link}\n\n${text.footer}\n`,
  };
}

// ───────── 用連結做的事 ─────────

export type FanRecord = {
  workspace: string;
  organizer: string;
  /** 有沒有進粉絲名單；只傳過訊息或還沒按確認信的人沒有名字和聯絡方式可以改 */
  person: boolean;
  name: string | null;
  tags: string[];
  points: { kind: "email" | "line"; value: string | null; stopped: boolean }[];
  accounts: { platform: Platform; name: string | null; email: string | null; phone: string | null; tags: string[]; fields: Record<string, unknown>; messages: number }[];
  entries: { title: string; at: string; confirmed: boolean; answers: { question: string; answer: string }[]; consent: string }[];
  messages: { at: string; mine: boolean; body: string | null }[];
};

/** 連結過期時回傳 null */
export async function loadFanData(db: Db, token: string): Promise<FanRecord[] | null> {
  const fan = readFanToken(token);
  if (!fan) return null;
  const { data, error } = await db.rpc("fan_data", fan);
  if (error) throw new Error(`無法讀取粉絲資料：${error.message}`);
  return data as unknown as FanRecord[];
}

export type FanChange = { kind: "stop" } | { kind: "rename"; name: string } | { kind: "erase" };
export type FanChangeResult = "done" | "busy" | "expired";

export async function changeFanData(db: Db, token: string, workspace: string, change: FanChange): Promise<FanChangeResult> {
  const fan = readFanToken(token);
  if (!fan) return "expired";
  const args = { ...fan, p_workspace: workspace };
  const { data, error } = await (change.kind === "stop" ? db.rpc("fan_stop", args) : change.kind === "rename" ? db.rpc("fan_rename", { ...args, p_name: change.name }) : db.rpc("fan_erase", args));
  if (error) throw new Error(`無法處理粉絲的要求：${error.message}`);
  if (data === "deleted") await flushErasedNow(db);
  // 已經停止或已經刪除時再按一次，結果一樣
  return data === "busy" ? "busy" : "done";
}
