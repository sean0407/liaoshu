import "server-only";
import { createHmac, randomInt } from "node:crypto";
import { renderSVG } from "uqr";
import { fanText, type FanErrorCode, type FanText } from "@/i18n/fan";
import { BRAND } from "../brand";
import type { Db } from "../db/client";
import type { OutMessage } from "../flow/runner";
import { PLATFORM_NAME } from "../platforms";
import { limitKey } from "../rate-limit";
import { pageUrl } from "./contact-link";
import { deadlineText } from "./deadline";
import { checkEntry, giftOf, loadPage, type EntryDeps, type EntryInput, type LoadedPage } from "./entries";
import { readLocale } from "./types";

// 用 LINE 領取：畫面給粉絲一組一次性代碼，粉絲從自己的 LINE 傳給官方帳號，就算本人確認。
// 不需要客戶另外申請 LINE 登入，也不會把轉傳連結的人和原本的人併在一起。

/** 不用容易看錯的 0、O、1、I、L */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_LENGTH = 8;
const CODE = /#([2-9A-HJKMNP-Z]{8})(?![0-9A-Z])/gi;

/** 給畫面的部分：打開 LINE 的連結、電腦用的 QR Code，以及打不開時自己輸入的內容 */
export type LineInvite = { name: string; id: string; code: string; url: string; qr: string };

const hashCode = (code: string) => limitKey("line-code", code);

/** 這個活動現在能不能用 LINE。官方帳號被移除或中斷時回傳 null，畫面會退回 Email。 */
export const lineOf = (page: Pick<LoadedPage, "line">) => (page.line?.status === "connected" && page.line.username ? { name: page.line.name, id: `@${page.line.username}` } : null);

/** short：QR Code 裡的內容越短格子越大，越好掃；要讓粉絲看清楚身分的訊息不能省。 */
function invite(line: { name: string; id: string }, code: string, message: string, short = ""): LineInvite {
  const link = (text: string) => `https://line.me/R/oaMessage/${encodeURIComponent(line.id)}/?${encodeURIComponent(`${text}\n#${code}`.trim())}`;
  return { ...line, code: `#${code}`, url: link(message), qr: renderSVG(link(short), { border: 2, pixelSize: 4 }) };
}

const newCode = () => Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

/** 同一筆紀錄在同一段時間算出同一組代碼：重新整理確認頁時，已經寫在 LINE 裡的那組還能用。 */
function linkCode(entryId: string, at: string): string {
  const bytes = createHmac("sha256", `line-link:${process.env.TOKEN_ENCRYPTION_KEY}`).update(`${entryId}:${Date.parse(at)}`).digest();
  return Array.from({ length: CODE_LENGTH }, (_, i) => ALPHABET[bytes.readUInt16BE(i * 2) % ALPHABET.length]).join("");
}
/** 代碼 30 分鐘有效；剩不到 10 分鐘就換新的 */
const REUSE_CODE_MS = 20 * 60_000;

export type LineEntryResult = { ok: true; invite: LineInvite } | { ok: false; error: FanErrorCode };

/** 粉絲選擇用 LINE：先存答案，等代碼從 LINE 傳來才算完成 */
export async function startLineEntry(input: Omit<EntryInput, "email" | "consent" | "website">, deps: Omit<EntryDeps, "send">): Promise<LineEntryResult> {
  const checked = await checkEntry(input, deps);
  if (!checked.ok) return checked;
  const { page, base, contact, quota } = checked;
  const line = lineOf(page);
  if (!line) {
    await quota.release();
    return { ok: false, error: "stale" };
  }
  const text = fanText(readLocale(page.locale));
  const { organizer, giftName, kind } = page.content;
  const consent = [text.line.consent(organizer), text.line.consentDetail(organizer, BRAND.name)];
  if (kind === "draw") consent.push(text.proof.notice);
  if (contact) consent.push(text.linked(organizer, PLATFORM_NAME[contact.platform], contact.name));
  const code = newCode();
  const { error } = await deps.db.from("page_entries").insert({ ...base, consent_text: consent.join("\n"), line_code_hash: hashCode(code), line_code_at: new Date().toISOString() });
  if (error) {
    await quota.release();
    throw new Error(`無法儲存活動紀錄：${error.message}`);
  }
  return { ok: true, invite: invite(line, code, kind === "draw" ? text.line.drawMessage(page.title) : text.line.message(giftName)) };
}

/** am***@gmail.com。粉絲在 LINE 送出前看得到，收到轉傳連結的人會發現不是自己。 */
export const maskEmail = (email: string) => email.replace(/^([^@]{2}(?=[^@]{2})|[^@])[^@]*/, "$1***");

/** 用 Email 剛確認完的人也能加 LINE：代碼綁在他這次的紀錄上，傳來後兩邊合成同一位 */
export async function offerLine(db: Db, page: LoadedPage, entry: { id: string; email: string | null; person_id: string | null; line_code_at: string | null }): Promise<LineInvite | null> {
  const line = lineOf(page);
  if (!line || !entry.email || !entry.person_id) return null;
  const { data: known, error } = await db.from("contact_points").select("id").eq("person_id", entry.person_id).eq("kind", "line").limit(1);
  if (error || known.length > 0) return null;
  const text = fanText(readLocale(page.locale));
  const { organizer } = page.content;
  const at = entry.line_code_at && Date.now() - Date.parse(entry.line_code_at) < REUSE_CODE_MS ? entry.line_code_at : new Date().toISOString();
  const code = linkCode(entry.id, at);
  const saved = await db.from("page_entries").update({ line_code_hash: hashCode(code), line_code_at: at, line_consent_text: [text.line.offerConsent(organizer), text.line.consentDetail(organizer, BRAND.name)].join("\n") }).eq("id", entry.id).is("line_code_used_at", null).select("id");
  // 代碼用過了（包括不能合併的）就不再給
  if (saved.error || saved.data.length === 0) return null;
  const message = text.line.linkMessage(maskEmail(entry.email));
  return invite(line, code, message, message);
}

const reply = (text: string, button?: { title: string; url: string }): OutMessage => ({ text, buttons: button ? [{ type: "url", ...button }] : [], quickReplies: [] });

/** 粉絲從 LINE 傳來的訊息帶著代碼時，完成參加並回傳要回覆的內容；不是代碼就回傳 null，照一般訊息處理。 */
export async function claimByLine(db: Db, contact: { id: string; is_follower: boolean | null }, account: string | null, message: string, sentAt: Date): Promise<OutMessage[] | null> {
  // 我們的代碼寫在最後一行；活動名稱自己帶的 # 文字不算
  const code = [...message.matchAll(CODE)].at(-1)?.[1].toUpperCase();
  if (!code) return null;
  const { data, error } = await db.rpc("confirm_line_entry", { p_contact: contact.id, p_code_hash: hashCode(code), p_at: sentAt.toISOString() }).single();
  if (error?.message.includes("page_blocked")) return null;
  if (error) throw new Error(`無法確認活動代碼：${error.message}`);
  if (data.result === "not_found") return null;
  const { data: entry, error: entryError } = await db.from("page_entries").select("page_id, gift, email").eq("id", data.entry_id).single();
  if (entryError) throw new Error(`無法讀取活動紀錄：${entryError.message}`);
  const page = await loadPage(db, "id", entry.page_id);
  if (!page) return null;
  const text = fanText(readLocale(page.locale));
  const { organizer } = page.content;
  // 還不確定有沒有加好友的，提醒他加：沒有加好友，之後的消息收不到。加的是收到訊息的這個帳號。
  const friend = account && contact.is_follower !== true ? [reply(text.line.addFriendBody(organizer), { title: text.line.addFriend, url: `https://line.me/R/ti/p/${encodeURIComponent(`@${account}`)}` })] : [];
  const again = { title: text.dm.button, url: pageUrl(page.slug) };

  // 用 Email 領過的人不用再拿代碼，加好友就好
  if (entry.email && (data.result === "expired" || data.result === "used")) return [reply(text.line.reply.linkFailed(organizer)), ...friend];
  if (data.result === "expired" || data.result === "used") return [reply(text.line.reply[data.result], again)];
  if (data.result === "closed") return [reply(text.errors.closed)];
  if (entry.email) return [reply(text.line.reply.linked(organizer)), ...friend];
  return [...giftReply(page, entry.gift, text, data.result === "already"), ...friend];
}

function giftReply(page: LoadedPage, promised: unknown, text: FanText, again: boolean): OutMessage[] {
  const gift = giftOf(page, promised);
  const wording = page.content.kind === "draw" ? text.draw : text;
  const lines = [...(again ? [wording.alreadyDone] : []), gift.thanks];
  if (page.content.kind === "draw") lines.push(text.draw.joined(page.ends_at && deadlineText(page.ends_at, readLocale(page.locale))));
  return [reply(lines.join("\n\n"), gift.giftUrl ? { title: text.line.openGift, url: gift.giftUrl } : undefined)];
}
