import "server-only";
import { createHash, createHmac, randomBytes } from "node:crypto";
import type { z } from "zod";
import { deadlineText } from "./deadline";
import { fanText, type FanErrorCode } from "@/i18n/fan";
import { appUrl } from "../app-url";
import { BRAND } from "../brand";
import { mailAddress } from "../email/address";
import { escapeHtml, MailError, type SendEmail } from "../email/send";
import { normalizeEmail } from "../flow/runner";
import type { AdminDb } from "../supabase/admin";
import { emailKey, giftSchema, pageContentSchema, readLocale, resolveAnswers, toPublicPage, type PageContent, type PublicPage } from "./types";
import { SLUG } from "./visible";

// 公開活動頁的讀取、送出與驗證。粉絲沒有登入，所以用伺服器連線查詢，
// 每個函式只回傳粉絲可以看到的內容。

const PAGE_COLUMNS = "id, workspace_id, slug, title, locale, status, tags, ends_at, updated_at, content" as const;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

async function loadPage(db: AdminDb, column: "slug" | "id", value: string) {
  const { data, error } = await db.from("activity_pages").select(PAGE_COLUMNS).eq(column, value).maybeSingle();
  if (error) throw new Error(`無法讀取活動頁：${error.message}`);
  // 草稿等於不存在：沒上線前外人打不開。
  if (!data || data.status === "draft") return null;
  const content = pageContentSchema.safeParse(data.content);
  if (!content.success) throw new Error(`活動頁 ${data.id} 的內容格式不正確`);
  return { ...data, content: content.data satisfies PageContent };
}

const isOpen = (page: { status: string; ends_at: string | null }, now: Date) =>
  page.status === "live" && (!page.ends_at || Date.parse(page.ends_at) > now.getTime());

/** 給公開頁用。草稿與不存在都回傳 null；暫停或過期時 open 為 false。 */
export async function getPublicPage(db: AdminDb, slug: string, now = new Date()): Promise<{ page: PublicPage; open: boolean } | null> {
  if (!SLUG.test(slug)) return null;
  const row = await loadPage(db, "slug", slug);
  return row ? { page: toPublicPage(row), open: isOpen(row, now) } : null;
}

// ───────── 次數限制 ─────────

/** 同一個網路位址 10 分鐘內的送出次數。現場活動會有很多人共用同一個網路，所以不能太低。 */
const IP_LIMIT = { window: 600, max: 40 };
/** 同一個信箱在同一個活動每小時的驗證信。比全平台的上限低，別人用某個活動灌你的信箱時，你還是能參加其他活動 */
const EMAIL_PAGE_LIMIT = { window: 3600, max: 3 };
/** 同一個信箱收到的驗證信，全平台合計，避免被拿來騷擾別人 */
const EMAIL_LIMIT = { window: 3600, max: 6 };
const EMAIL_DAY_LIMIT = { window: 86400, max: 12 };
/** 單一活動每小時、單一商家每天的驗證信總數 */
const PAGE_LIMIT = { window: 3600, max: 3000 };
const WORKSPACE_DAY_LIMIT = { window: 86400, max: 5000 };
/** 同一個來源每天能用掉單一商家多少封，免得一個人就把整個商家的額度用完 */
const IP_WORKSPACE_DAY_LIMIT = { window: 86400, max: 1000 };

/** IP 與 Email 只存加了密鑰的雜湊，資料庫外流也推不回原值 */
export function limitKey(kind: string, value: string): string {
  const secret = process.env.TOKEN_ENCRYPTION_KEY;
  if (!secret) throw new Error("TOKEN_ENCRYPTION_KEY is not set");
  return `${kind}:${createHmac("sha256", `rate-limit:${secret}`).update(value).digest("base64url")}`;
}

/** IPv6 使用者拿得到整段位址，只看前 64 位元，換位址也算同一個來源 */
export function ipBucket(ip: string): string {
  if (!ip.includes(":") || ip.toLowerCase().startsWith("::ffff:")) return ip.replace(/^::ffff:/i, "");
  const [head, tail = ""] = ip.toLowerCase().split("%")[0].split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return full.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, "")).join(":");
}

async function allow(db: AdminDb, key: string, limit: { window: number; max: number }): Promise<boolean> {
  const { data, error } = await db.rpc("hit_rate_limit", { p_key: key, p_window_seconds: limit.window, p_max: limit.max });
  if (error) throw new Error(`無法檢查次數限制：${error.message}`);
  return data === true;
}

type Quota<Name extends string> = { name: Name; key: string; limit: { window: number; max: number } };

/** 全部在上限內才一起扣，回傳退還用的函式；任何一項超過就都不扣，回傳那一項的名稱。 */
async function takeAll<Name extends string>(db: AdminDb, quotas: Quota<Name>[]): Promise<{ over: Name } | { over: null; release: () => Promise<void> }> {
  const keys = quotas.map((q) => q.key);
  const { data, error } = await db
    .rpc("take_rate_limits", { p_keys: keys, p_windows: quotas.map((q) => q.limit.window), p_maxes: quotas.map((q) => q.limit.max) })
    .single();
  if (error) throw new Error(`無法檢查次數限制：${error.message}`);
  if (data.exceeded) return { over: quotas[data.exceeded - 1].name };
  const release = async () => {
    const { error } = await db.rpc("release_rate_limits", { p_keys: keys, p_window_starts: data.window_starts });
    if (error) console.error("[pages] 無法還回寄信次數：", error.message);
  };
  return { over: null, release };
}

/** 粉絲填的信箱，整理成比對與寄送用的寫法；格式不對時回傳 null */
export function entryEmail(input: string): string | null {
  const value = normalizeEmail(input);
  return value && mailAddress(value);
}

// ───────── 送出 ─────────

export type EntryInput = {
  slug: string;
  revision: string;
  picks: number[];
  email: string;
  consent: boolean;
  /** 隱藏欄位，只有機器人會填 */
  website: string;
};

export type EntryDeps = { db: AdminDb; send: SendEmail; ip: string; now?: Date };
export type EntryResult = { ok: true; email: string } | { ok: false; error: FanErrorCode };

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** 粉絲送出：檢查、存成待驗證，再寄驗證信。這時還不會進粉絲名單。 */
export async function submitEntry(input: EntryInput, { db, send, ip, now = new Date() }: EntryDeps): Promise<EntryResult> {
  const error = (code: FanErrorCode): EntryResult => ({ ok: false, error: code });
  const email = entryEmail(input.email);
  if (!email) return error("email");
  if (!input.consent) return error("consent");
  // 不讓機器人知道被擋下。
  if (input.website) return { ok: true, email };

  // 先擋來源再查資料，大量灌水時不會一直查活動頁。
  if (!(await allow(db, limitKey("ip", ipBucket(ip)), IP_LIMIT))) return error("busy");
  if (!SLUG.test(input.slug)) return error("ended");
  const page = await loadPage(db, "slug", input.slug);
  if (!page || !isOpen(page, now)) return error("ended");
  if (Date.parse(input.revision) !== Date.parse(page.updated_at)) return error("stale");
  const resolved = resolveAnswers(page.content, input.picks);
  if (!resolved) return error("stale");

  const key = emailKey(email);
  const quota = await takeAll(db, [
    { name: "email", key: limitKey("email-page", `${page.id}:${key}`), limit: EMAIL_PAGE_LIMIT },
    { name: "email", key: limitKey("email", key), limit: EMAIL_LIMIT },
    { name: "email", key: limitKey("email-day", key), limit: EMAIL_DAY_LIMIT },
    { name: "活動每小時", key: `page:${page.id}`, limit: PAGE_LIMIT },
    { name: "同一來源每天", key: limitKey("ip-workspace", `${page.workspace_id}:${ipBucket(ip)}`), limit: IP_WORKSPACE_DAY_LIMIT },
    { name: "商家每天", key: `workspace:${page.workspace_id}`, limit: WORKSPACE_DAY_LIMIT },
  ]);
  if (quota.over === "email") return error("tooMany");
  if (quota.over) {
    console.error(`[pages] 活動 ${page.id} 的驗證信達到「${quota.over}」上限`);
    return error("busy");
  }

  const text = fanText(readLocale(page.locale));
  const { organizer, giftName, thanks, kind } = page.content;
  const giftUrl = giftUrlOf(page.content);
  const token = randomBytes(32).toString("base64url");
  const { data: entry, error: insertError } = await db
    .from("page_entries")
    .insert({
      workspace_id: page.workspace_id,
      page_id: page.id,
      email,
      email_key: key,
      answers: resolved.answers,
      tags: [...new Set([...page.tags, ...resolved.tags])],
      consent_text: `${text.consent(organizer)}\n${text.consentDetail(organizer, BRAND.name)}`,
      token_hash: hashToken(token),
      gift: { giftName, thanks, giftUrl },
    })
    .select("id")
    .single();
  if (insertError) {
    await quota.release();
    throw new Error(`無法儲存活動紀錄：${insertError.message}`);
  }

  // 代碼放在 # 後面，不會進伺服器紀錄；信箱的自動掃描只會打開頁面，不會替粉絲按下確認。
  const link = `${appUrl()}/p/${page.slug}/confirm#${token}`;
  try {
    await send(confirmEmail({ to: email, organizer, giftName, title: page.title, link, locale: page.locale, draw: kind === "draw", endsAt: page.ends_at }));
  } catch (err) {
    console.error("[pages] 驗證信寄送失敗：", err instanceof MailError ? err.message : "未預期的錯誤");
    await db.from("page_entries").delete().eq("id", entry.id).is("confirmed_at", null);
    // 收件地址被拒絕時次數照算，免得有人拿假信箱一直試，拖累寄件網域的信譽。
    if (err instanceof MailError && err.rejected) return error("email");
    await quota.release();
    return error("failed");
  }
  return { ok: true, email };
}

export function confirmEmail(p: { to: string; organizer: string; giftName: string; title: string; link: string; locale: string; draw?: boolean; endsAt?: string | null }) {
  const locale = readLocale(p.locale);
  const { mail } = fanText(locale);
  const body = p.draw ? mail.drawBody(p.organizer, p.title, p.endsAt ? deadlineText(p.endsAt, locale) : null) : mail.body(p.organizer, p.title);
  const button = p.draw ? mail.drawButton : mail.button;
  const footer = mail.footer(p.organizer, BRAND.name);
  const html = `<!doctype html>
<html lang="${readLocale(p.locale) === "en" ? "en" : "zh-Hant"}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
  <body style="margin:0;padding:24px 16px;background:#f3f7ee;font-family:-apple-system,'PingFang TC','Noto Sans TC',sans-serif;color:#1c2b21;">
    <div style="max-width:440px;margin:0 auto;background:#ffffff;border-radius:16px;padding:28px 24px;">
      <p style="margin:0 0 12px;line-height:1.7;">${escapeHtml(mail.hello)}</p>
      <p style="margin:0 0 22px;line-height:1.7;">${escapeHtml(body)}</p>
      <p style="margin:0 0 24px;">
        <a href="${escapeHtml(p.link)}" style="display:inline-block;background:#1f7a4d;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600;">${escapeHtml(button)}</a>
      </p>
      <p style="margin:0;font-size:13px;line-height:1.7;color:#55655a;">${escapeHtml(footer)}</p>
    </div>
  </body>
</html>`;
  return {
    to: p.to,
    // 標明由平台代寄，商家不能用別的單位的名義直接寄信。
    fromName: mail.from(p.organizer, BRAND.name),
    subject: p.draw ? mail.drawSubject(p.title) : mail.subject(p.giftName),
    html,
    text: `${mail.hello}\n\n${body}\n\n${p.link}\n\n${footer}\n`,
  };
}

// ───────── 驗證 ─────────

/** 抽獎登記後還沒有獎品可以領，編輯器換玩法時留下的連結不能給出去 */
const giftUrlOf = (content: PageContent) => (content.kind === "draw" ? "" : content.giftUrl);

export type Gift = z.infer<typeof giftSchema> & { again: boolean };
export type ConfirmResult = { ok: true; gift: Gift } | { ok: false; error: FanErrorCode };

/** 粉絲按下信裡的確認：進粉絲名單，並拿到禮物內容。活動之後才結束也照樣給。 */
export async function confirmEntry({ slug, token }: { slug: string; token: string }, db: AdminDb): Promise<ConfirmResult> {
  if (!TOKEN.test(token) || !SLUG.test(slug)) return { ok: false, error: "link" };
  const { data, error } = await db.rpc("confirm_page_entry", { p_token_hash: hashToken(token), p_slug: slug }).single();
  if (error) throw new Error(`無法驗證活動紀錄：${error.message}`);
  if (data.result === "not_found") return { ok: false, error: "link" };
  if (data.result === "expired") return { ok: false, error: "expired" };
  if (data.result === "closed") return { ok: false, error: "closed" };
  const page = await loadPage(db, "id", data.page_id);
  if (!page) return { ok: false, error: "unavailable" };
  const { data: entry, error: entryError } = await db.from("page_entries").select("gift").eq("token_hash", hashToken(token)).maybeSingle();
  if (entryError) throw new Error(`無法讀取禮物內容：${entryError.message}`);
  // 名稱沒變就給最新的內容，商家才能修正錯的連結；換成別的禮物時，給送出當下承諾的那一份。
  const promised = giftSchema.safeParse(entry?.gift);
  const current = { ...page.content, giftUrl: giftUrlOf(page.content) };
  const source = promised.success && promised.data.giftName !== current.giftName ? promised.data : current;
  const { giftName, thanks, giftUrl } = source;
  return { ok: true, gift: { giftName, thanks, giftUrl, again: data.result === "already" } };
}

/** 沒驗證的送出紀錄只留 7 天，過期的次數限制一併清掉 */
export async function purgePageLeftovers(db: AdminDb, now = new Date()): Promise<number> {
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 3600 * 1000).toISOString();
  const entries = await db.from("page_entries").delete({ count: "exact" }).is("confirmed_at", null).lt("created_at", daysAgo(7));
  if (entries.error) throw new Error(entries.error.message);
  const limits = await db.rpc("purge_rate_limits");
  if (limits.error) throw new Error(limits.error.message);
  return entries.count ?? 0;
}
