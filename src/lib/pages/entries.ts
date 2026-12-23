import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { z } from "zod";
import { deadlineText } from "./deadline";
import { fanText, type FanErrorCode } from "@/i18n/fan";
import { appUrl } from "../app-url";
import { BRAND } from "../brand";
import { mailAddress } from "../email/address";
import { escapeHtml, MailError, type SendEmail } from "../email/send";
import { normalizeEmail } from "../flow/runner";
import { hasEntryRoom } from "../limits";
import { getPlan } from "../plans";
import type { Db } from "../db/client";
import { allow, ipBucket, limitKey, takeAll, type Quota } from "../rate-limit";
import { PLATFORM_NAME } from "../platforms";
import { claimedContact, purgeLinks } from "./contact-link";
import { lineOf, offerLine, type LineInvite } from "./line-entry";
import { emailKey, giftSchema, pageContentSchema, readLocale, resolveAnswers, toPublicPage, type PageContent, type PublicPage } from "./types";

// 公開活動頁的讀取、送出與驗證。粉絲沒有登入，所以用伺服器連線查詢，
// 每個函式只回傳粉絲可以看到的內容。

const PAGE_COLUMNS = "id, workspace_id, slug, title, locale, status, tags, ends_at, updated_at, content, blocked_at, search_listed, workspace:workspaces (id, plan, suspended_at), line:channels!activity_pages_line_channel_fk (name, username, status)" as const;
const SLUG = /^[a-z0-9]{6,40}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export type LoadedPage = NonNullable<Awaited<ReturnType<typeof loadPage>>>;

export async function loadPage(db: Db, column: "slug" | "id", value: string) {
  const { data, error } = await db.from("activity_pages").select(PAGE_COLUMNS).eq(column, value).maybeSingle();
  if (error) throw new Error(`無法讀取活動頁：${error.message}`);
  // 草稿等於不存在：沒上線前外人打不開。
  if (!data || data.status === "draft") return null;
  // 平台停用的活動或帳號：和不存在一樣，不再讓人看到或留資料。
  if (data.blocked_at || data.workspace.suspended_at) return null;
  const content = pageContentSchema.safeParse(data.content);
  if (!content.success) throw new Error(`活動頁 ${data.id} 的內容格式不正確`);
  return { ...data, content: content.data satisfies PageContent };
}

const isOpen = (page: { status: string; ends_at: string | null }, now: Date) =>
  page.status === "live" && (!page.ends_at || Date.parse(page.ends_at) > now.getTime());

/** 給公開頁用。草稿與不存在都回傳 null；暫停或過期時 open 為 false；主辦人的額度用完時 full 為 true；listed 是可不可以給搜尋引擎收錄。 */
export async function getPublicPage(db: Db, slug: string, now = new Date()): Promise<{ page: PublicPage; open: boolean; full: boolean; listed: boolean } | null> {
  if (!SLUG.test(slug)) return null;
  const row = await loadPage(db, "slug", slug);
  if (!row) return null;
  const open = isOpen(row, now);
  return { page: toPublicPage({ ...row, line: lineOf(row) !== null }), open, full: open && !(await hasEntryRoom(db, row.workspace, now)), listed: open && row.search_listed };
}

/** 商家打開收錄、正在進行、沒有被停用的活動，給網站地圖用。最近更新的在前，最多 1,000 個 */
export async function listedPages(db: Db, now = new Date()): Promise<{ slug: string; updated_at: string }[]> {
  const { data, error } = await db
    .from("activity_pages")
    .select("slug, updated_at, workspace:workspaces!inner (id)")
    .eq("search_listed", true)
    .eq("status", "live")
    .is("blocked_at", null)
    .is("workspace.suspended_at", null)
    .or(`ends_at.is.null,ends_at.gt.${now.toISOString()}`)
    .order("updated_at", { ascending: false })
    .limit(1000);
  if (error) throw new Error(`無法讀取可收錄的活動：${error.message}`);
  return data.map(({ slug, updated_at }) => ({ slug, updated_at }));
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
/** 同一個來源每天能送出單一商家的幾筆：每月額度的一成，至少 50 筆、最多 1,000 筆。免得一個人就把整個商家的額度用完 */
function ipWorkspaceLimit(planId: string) {
  const { monthlyEntries } = getPlan(planId);
  return { window: 86400, max: Math.min(1000, Math.max(50, (monthlyEntries ?? Infinity) / 10)) };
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
  /** 這個瀏覽器的代號，見 entryCookie */
  browser?: string;
  /** 從留言後的私訊過來時，這個瀏覽器領走的代碼 */
  claim?: string;
};

export type EntryDeps = { db: Db; send: SendEmail; ip: string; now?: Date };
export type EntryResult = { ok: true; email: string } | { ok: false; error: FanErrorCode };

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** 送出前的共同檢查：來源次數、活動還開不開、內容有沒有改過、答案對不對，再扣這次的次數。 */
export async function checkEntry(
  input: Pick<EntryInput, "slug" | "revision" | "picks" | "claim">,
  { db, ip, now = new Date() }: Omit<EntryDeps, "send">,
  more: (page: LoadedPage) => Quota<"email">[] = () => [],
) {
  const error = (code: FanErrorCode) => ({ ok: false as const, error: code });
  // 先擋來源再查資料，大量灌水時不會一直查活動頁。
  if (!(await allow(db, limitKey("ip", ipBucket(ip)), IP_LIMIT))) return error("busy");
  if (!SLUG.test(input.slug)) return error("ended");
  const page = await loadPage(db, "slug", input.slug);
  if (!page || !isOpen(page, now)) return error("ended");
  if (Date.parse(input.revision) !== Date.parse(page.updated_at)) return error("stale");
  const resolved = resolveAnswers(page.content, input.picks);
  if (!resolved) return error("stale");
  if (!(await hasEntryRoom(db, page.workspace, now))) return error("full");

  const quota = await takeAll(db, [
    ...more(page),
    { name: "活動每小時", key: `page:${page.id}`, limit: PAGE_LIMIT },
    { name: "同一來源每天", key: limitKey("ip-workspace", `${page.workspace_id}:${ipBucket(ip)}`), limit: ipWorkspaceLimit(page.workspace.plan) },
    { name: "商家每天", key: `workspace:${page.workspace_id}`, limit: WORKSPACE_DAY_LIMIT },
  ]);
  if (quota.over === "email") return error("tooMany");
  if (quota.over) {
    console.error(`[pages] 活動 ${page.id} 的送出次數達到「${quota.over}」上限`);
    return error("busy");
  }
  // 接不起來不影響參加
  const contact = await claimedContact(db, page.slug, input.claim).catch((err: Error) => {
    console.error("[pages]", err.message);
    return null;
  });
  const { giftName, thanks } = page.content;
  const base = {
    workspace_id: page.workspace_id,
    page_id: page.id,
    answers: resolved.answers,
    tags: [...new Set([...page.tags, ...resolved.tags])],
    contact_id: contact?.contactId ?? null,
    gift: { giftName, thanks, giftUrl: giftUrlOf(page.content) },
  };
  return { ok: true as const, page, base, contact, quota };
}

/** 粉絲送出：檢查、存成待驗證，再寄驗證信。這時還不會進粉絲名單。 */
export async function submitEntry(input: EntryInput, { db, send, ip, now = new Date() }: EntryDeps): Promise<EntryResult> {
  const error = (code: FanErrorCode): EntryResult => ({ ok: false, error: code });
  const email = entryEmail(input.email);
  if (!email) return error("email");
  if (!input.consent) return error("consent");
  // 不讓機器人知道被擋下。
  if (input.website) return { ok: true, email };

  const key = emailKey(email);
  const checked = await checkEntry(input, { db, ip, now }, (page) => [
    { name: "email", key: limitKey("email-page", `${page.id}:${key}`), limit: EMAIL_PAGE_LIMIT },
    { name: "email", key: limitKey("email", key), limit: EMAIL_LIMIT },
    { name: "email", key: limitKey("email-day", key), limit: EMAIL_DAY_LIMIT },
  ]);
  if (!checked.ok) return checked;
  const { page, base, contact, quota } = checked;

  const text = fanText(readLocale(page.locale));
  const { organizer, giftName, kind } = page.content;
  const token = randomBytes(32).toString("base64url");
  const consent = [text.consent(organizer), text.consentDetail(organizer, BRAND.name)];
  if (kind === "draw") consent.push(text.proof.notice);
  if (contact) consent.push(text.linked(organizer, PLATFORM_NAME[contact.platform], contact.name));
  const { data: entry, error: insertError } = await db
    .from("page_entries")
    .insert({ ...base, email, email_key: key, consent_text: consent.join("\n"), token_hash: hashToken(token), browser_hash: input.browser ? hashToken(input.browser) : null })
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
export type ConfirmResult = { ok: true; gift: Gift; /** 確認完的人可以順便加 LINE */ invite: LineInvite | null } | { ok: false; error: FanErrorCode };

/** 粉絲按下信裡的確認：進粉絲名單，並拿到禮物內容。活動之後才結束也照樣給。 */
export async function confirmEntry({ slug, token }: { slug: string; token: string }, db: Db, browser?: string): Promise<ConfirmResult> {
  if (!TOKEN.test(token) || !SLUG.test(slug)) return { ok: false, error: "link" };
  const { data, error } = await db.rpc("confirm_page_entry", { p_token_hash: hashToken(token), p_slug: slug }).single();
  if (error?.message.includes("page_blocked")) return { ok: false, error: "unavailable" };
  if (error) throw new Error(`無法驗證活動紀錄：${error.message}`);
  if (data.result === "not_found") return { ok: false, error: "link" };
  if (data.result === "expired") return { ok: false, error: "expired" };
  if (data.result === "closed") return { ok: false, error: "closed" };
  const page = await loadPage(db, "id", data.page_id);
  if (!page) return { ok: false, error: "unavailable" };
  const { data: entry, error: entryError } = await db.from("page_entries").select("id, gift, email, person_id, browser_hash, line_code_at").eq("token_hash", hashToken(token)).maybeSingle();
  if (entryError) throw new Error(`無法讀取禮物內容：${entryError.message}`);
  // 只給當初送出的那個瀏覽器：這封信可能被轉寄，打開的不一定是本人。代碼過期了，再打開這封信會給新的。
  const self = Boolean(browser && entry?.browser_hash && hashToken(browser) === entry.browser_hash);
  const invite = entry && self ? await offerLine(db, page, entry) : null;
  return { ok: true, gift: { ...giftOf(page, entry?.gift), again: data.result === "already" }, invite };
}

/** 名稱沒變就給最新的內容，商家才能修正錯的連結；換成別的禮物時，給送出當下承諾的那一份。 */
export function giftOf(page: LoadedPage, saved: unknown): z.infer<typeof giftSchema> {
  const promised = giftSchema.safeParse(saved);
  const current = { ...page.content, giftUrl: giftUrlOf(page.content) };
  const { giftName, thanks, giftUrl } = promised.success && promised.data.giftName !== current.giftName ? promised.data : current;
  return { giftName, thanks, giftUrl };
}

/** 沒驗證的送出紀錄只留 7 天，過期的次數限制一併清掉 */
export async function purgePageLeftovers(db: Db, now = new Date()): Promise<number> {
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 3600 * 1000).toISOString();
  const entries = await db.from("page_entries").delete({ count: "exact" }).is("confirmed_at", null).lt("created_at", daysAgo(7));
  if (entries.error) throw new Error(entries.error.message);
  await purgeLinks(db, now);
  // 處理完的檢舉留半年備查
  const reports = await db.from("page_reports").delete().lt("resolved_at", daysAgo(180));
  if (reports.error) throw new Error(reports.error.message);
  const limits = await db.rpc("purge_rate_limits");
  if (limits.error) throw new Error(limits.error.message);
  return entries.count ?? 0;
}
