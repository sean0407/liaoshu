import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { drawWinnersAction, savePageAction } from "@/app/actions/pages";
import { fromTemplateAction } from "@/app/actions/page-ai";
import { POST } from "@/app/api/webhooks/line/route";
import { fanText } from "@/i18n/fan";
import { t } from "@/i18n/app";
import { listPages, loadDraws } from "@/lib/pages/lists";
import { confirmEntry, getPublicPage } from "@/lib/pages/entries";
import { maskEmail, startLineEntry } from "@/lib/pages/line-entry";
import { admin, closePage, content, join, newPage, randomIp, removeTenant, submit, tenant, type Tenant } from "./helpers/db";
import { fakeLine, lineChannel, lineFollow, lineRequestTo, lineText, lineUser } from "./helpers/line";

// 活動頁用 LINE 領取，以及 LINE 和 Email 合成同一位粉絲（AC02、AC10）。

const mocks = vi.hoisted(() => ({ later: null as null | (() => Promise<unknown>), ctx: null as unknown }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void (mocks.later = run) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", () => ({ requireContext: async () => mocks.ctx }));

type Channel = Awaited<ReturnType<typeof lineChannel>>;
type Page = Awaited<ReturnType<typeof newPage>>;
const text = fanText("zh-TW").line;

let a: Tenant;
let b: Tenant;
let channel: Channel;
let line: ReturnType<typeof fakeLine>;
beforeAll(async () => {
  [a, b] = await Promise.all([tenant(), tenant()]);
  mocks.ctx = a.ctx;
  channel = await lineChannel(a.workspaceId);
});
afterAll(async () => {
  await removeTenant(a);
  await removeTenant(b);
});
beforeEach(() => {
  vi.stubEnv("APP_URL", "https://liaoshu.test");
  vi.stubEnv("SUBREQUEST_LIMIT", "500");
  line = fakeLine();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const linePage = (patch: Parameters<typeof newPage>[1] = {}) => newPage(a.workspaceId, { line_channel_id: channel.id, ...patch });
async function start(page: Page, picks = [0], claim?: string) {
  const result = await startLineEntry({ slug: page.slug, revision: page.updated_at, picks, claim }, { db: admin, ip: randomIp() });
  if (!result.ok) throw new Error(result.error);
  return result.invite;
}
/** 粉絲按下「打開 LINE」後，聊天室裡預先寫好的那段字 */
const prepared = (url: string) => decodeURIComponent(url.split("/?")[1]);
async function say(userId: string, message: string, to = channel, rest = {}) {
  const before = line.sent().length;
  mocks.later = null;
  await POST(lineRequestTo(to, [lineText(userId, message, rest)]));
  await (mocks.later as null | (() => Promise<unknown>))?.();
  return JSON.stringify(line.sent().slice(before).map((c) => c.body!.messages));
}
const fanOf = async (userId: string, on = channel) =>
  (await admin.from("contacts").select("person_id, people (id, tags, source, source_page_id, contact_points (kind, value, opted_out_at), page_entries (page_id, answers, confirmed_at))").eq("channel_id", on.id).eq("external_user_id", userId).single()).data!.people!;
const total = async () => ((await a.client.rpc("fan_summary", { p_workspace: a.workspaceId, p_since: new Date(0).toISOString() })).data as { total: number }).total;

describe("用 LINE 領取", () => {
  it("傳出代碼就完成：在聊天室收到禮物，標籤、答案、來源都記在同一位", async () => {
    const page = await linePage({ tags: ["春季"] });
    expect((await getPublicPage(admin, page.slug))!.page.line).toBe(true);
    const invite = await start(page);
    expect(invite.url.startsWith("https://line.me/R/oaMessage/%40123abcde/?")).toBe(true);
    expect(prepared(invite.url)).toBe(`${text.message("底妝教學")}\n${invite.code}`);
    expect(invite.qr).toContain("<svg");
    const { data: pending } = await admin.from("page_entries").select("*").eq("page_id", page.id).single();
    expect(pending).toMatchObject({ confirmed_at: null, email: null });
    expect(JSON.stringify(pending)).not.toContain(invite.code.slice(1));
    expect(pending!.consent_text).toContain("LINE 顯示名稱");

    const user = lineUser();
    const before = await total();
    const got = await say(user, prepared(invite.url));
    expect(got).toContain("拿去用");
    expect(got).toContain("https://gift.example.com/secret");
    expect(got).toContain("line.me/R/ti/p/");
    expect(line.sent().map((c) => c.path)).toEqual(["/v2/bot/message/reply"]);
    expect(await fanOf(user)).toMatchObject({
      tags: ["春季", "油肌"],
      source: null,
      source_page_id: page.id,
      contact_points: [{ kind: "line", opted_out_at: null }],
      page_entries: [{ page_id: page.id, answers: [{ question: "膚質？", answer: "油" }] }],
    });
    expect(await total()).toBe(before + 1);
    // 再傳一次：禮物還在，不會多一筆
    expect(await say(user, `${invite.code.toLowerCase()} 謝謝`)).toContain(fanText("zh-TW").alreadyDone);
    expect((await listPages(a.client, a.workspaceId, 1)).rows.find((r) => r.id === page.id)!.fans).toBe(1);
  });

  it("已經是好友的人來參加：不改原本的來源，也不再請他加好友", async () => {
    const user = lineUser();
    await POST(lineRequestTo(channel, [lineFollow(user)]));
    await mocks.later!();
    // 一小時前就是好友。本機和資料庫的時鐘可能差幾十毫秒，不能只靠等幾毫秒分先後
    await admin.from("people").update({ first_reachable_at: new Date(Date.now() - 3600_000).toISOString() }).eq("id", (await fanOf(user)).id);
    const page = await linePage();
    const got = await say(user, prepared((await start(page)).url));
    expect(got).toContain("拿去用");
    expect(got).not.toContain("line.me/R/ti/p/");
    expect(await fanOf(user)).toMatchObject({ source: "line", source_page_id: null });
  });

  it("同一個人在同一個活動只算一次；代碼被別人用過、過期都不行", async () => {
    const page = await linePage();
    const [mine, again, late] = [await start(page), await start(page, [1]), await start(page)];
    const [user, other] = [lineUser(), lineUser()];
    await say(user, mine.code);
    expect(await say(user, again.code)).toContain(fanText("zh-TW").alreadyDone);
    expect((await fanOf(user)).page_entries).toHaveLength(1);
    expect(await say(other, mine.code)).toContain(text.reply.used);
    await admin.from("page_entries").update({ line_code_at: new Date(Date.now() - 31 * 60_000).toISOString() }).eq("page_id", page.id).is("confirmed_at", null);
    expect(await say(other, late.code)).toContain(text.reply.expired);
    expect((await fanOf(other)).page_entries).toEqual([]);
  });

  it("活動名稱裡有像代碼的字，也認得出最後面那組真的", async () => {
    const page = await linePage({ content: content({ giftName: "折扣 #ABCDEFGH" }) as never });
    expect(await say(lineUser(), prepared((await start(page)).url))).toContain("拿去用");
  });

  it("晚到的加好友通知不會蓋掉後來的退出；截止的抽獎也不會", async () => {
    const user = lineUser();
    await say(user, "嗨");
    const id = (await fanOf(user)).id;
    const quit = (at: number) => admin.from("contact_points").update({ opted_out_at: new Date(at).toISOString() }).eq("person_id", id);
    const optedOut = async () => (await fanOf(user)).contact_points[0].opted_out_at;
    await quit(Date.now() + 60_000);
    await POST(lineRequestTo(channel, [lineFollow(user)]));
    await mocks.later!();
    expect(await optedOut()).not.toBeNull();
    const draw = content({ kind: "draw", rules: "每人一次", winners: 1, giftUrl: "" });
    const page = await linePage({ content: draw as never, ends_at: new Date(Date.now() + 3600_000).toISOString() });
    await quit(Date.now() - 60_000);
    const invite = await start(page);
    await closePage(page.id);
    await say(user, invite.code);
    expect(await optedOut()).not.toBeNull();
  });

  it("別的商家的官方帳號收到代碼不算；不是代碼的訊息照平常處理", async () => {
    const page = await linePage();
    const theirs = await lineChannel(b.workspaceId);
    const { code } = await start(page);
    expect(await say(lineUser(), code, theirs)).toBe("[]");
    expect(await say(lineUser(), "#ABCDEFGH 是什麼")).toBe("[]");
    expect((await admin.from("page_entries").select("confirmed_at").eq("page_id", page.id).single()).data!.confirmed_at).toBeNull();
  });

  it("抽獎：截止前傳到才算；LINE 和 Email 是同一位時只有一次機會，得獎名單看得到 LINE 對話", async () => {
    const draw = content({ kind: "draw", rules: "每人一次", winners: 1, giftUrl: "" });
    const page = await linePage({ content: draw as never, ends_at: new Date(Date.now() + 3600_000).toISOString() });
    const late = await start(page);
    const user = lineUser();
    expect(await say(user, (await start(page)).code)).toContain("登記完成");
    // 同一位再用 Email 登記：先在別的活動把兩個接起來
    const other = await linePage();
    const { email, link } = await submit(other, undefined, [0], "phone");
    const linked = await confirmEntry(link, admin, "phone");
    if (!linked.ok || !linked.invite) throw new Error("沒有給代碼");
    await say(user, linked.invite.code);
    const second = await submit(page, email);
    expect(await confirmEntry(second.link, admin)).toMatchObject({ ok: true, gift: { again: true }, invite: null });
    await closePage(page.id);
    expect(await say(lineUser(), late.code)).toContain(fanText("zh-TW").errors.closed);
    expect((await loadDraws(a.client, a.workspaceId, page.id)).pool).toBe(1);
    expect(await drawWinnersAction({ page: page.id, draw: crypto.randomUUID(), after: null })).toMatchObject({ ok: true });
    const { draws } = await loadDraws(a.client, a.workspaceId, page.id);
    expect(draws[0].winners[0].person).toMatchObject({ email, reachable: true, lineContact: expect.any(String) });
  });
});

describe("LINE 和 Email 合成同一位", () => {
  /** 用 Email 參加完，拿到加 LINE 的代碼 */
  async function byEmail(page: Page, email?: string) {
    const sent = await submit(page, email, [0], "phone");
    const result = await confirmEntry(sent.link, admin, "phone");
    if (!result.ok) throw new Error(result.error);
    return { ...sent, invite: result.invite };
  }

  it("確認信箱後加 LINE：兩邊的標籤、答案、對話都在同一位，總人數不變", async () => {
    const [first, second] = [await linePage({ tags: ["LINE來的"] }), await linePage({ tags: ["信箱來的"] })];
    const user = lineUser();
    const { code } = await start(first);
    // 真人拿到代碼後至少過幾秒才加好友；本機資料庫的時鐘可能比測試程式慢，這裡把代碼的時間往前移
    await admin.from("page_entries").update({ line_code_at: new Date(Date.now() - 5000).toISOString() }).eq("page_id", first.id);
    await say(user, code);
    const { email, invite } = await byEmail(second);
    const before = await total();
    // 送出前就看得到是哪個信箱，收到轉傳的人會發現不是自己
    expect(prepared(invite!.url)).toContain(maskEmail(email));
    expect(prepared(invite!.url)).not.toContain(email);
    expect(await say(user, prepared(invite!.url))).toContain(text.reply.linked("小安美妝"));
    const fan = await fanOf(user);
    expect(fan.contact_points.map((c) => c.kind).sort()).toEqual(["email", "line"]);
    expect(fan.page_entries.map((e) => e.page_id).sort()).toEqual([first.id, second.id].sort());
    expect(fan.tags).toEqual(expect.arrayContaining(["LINE來的", "信箱來的"]));
    expect(fan.source_page_id).toBe(first.id);
    expect(await total()).toBe(before - 1);
    // 同一位之後再用 Email 參加，不會再請他加 LINE
    expect((await byEmail(await linePage(), email)).invite).toBeNull();
  });

  it("轉寄的確認信：後來打開的人拿不到加 LINE 的代碼", async () => {
    const page = await linePage();
    const { link, invite } = await byEmail(page);
    expect(invite).not.toBeNull();
    expect(await confirmEntry(link, admin, "other")).toMatchObject({ ok: true, gift: { again: true }, invite: null });
    expect(await confirmEntry(link, admin)).toMatchObject({ ok: true, invite: null });
    // 還沒點過就轉寄：別人的瀏覽器先點，也拿不到
    const forwarded = await submit(page, undefined, [0], "phone");
    expect(await confirmEntry(forwarded.link, admin, "other")).toMatchObject({ ok: true, gift: { again: false }, invite: null });
    const { data } = await admin.from("page_entries").select("line_code_hash").eq("email", forwarded.email).single();
    expect(data!.line_code_hash).toBeNull();
  });

  it("用同一個瀏覽器再打開確認信：還沒過期是同一組代碼，過期了才換新的，舊代碼不能再用", async () => {
    const page = await linePage();
    const { email, link } = await submit(page, undefined, [0], "phone");
    const first = await confirmEntry(link, admin, "phone");
    // 代碼已經寫在 LINE 的輸入框裡，重新整理確認頁不能讓它失效
    expect(await confirmEntry(link, admin, "phone")).toMatchObject({ invite: { code: first.ok && first.invite?.code } });
    await admin.from("page_entries").update({ line_code_at: new Date(Date.now() - 25 * 60_000).toISOString() }).eq("email", email);
    const again = await confirmEntry(link, admin, "phone");
    if (!first.ok || !again.ok) throw new Error("沒有確認成功");
    expect(again.gift.again).toBe(true);
    const user = lineUser();
    expect(await say(user, first.invite!.code)).not.toContain(text.reply.linked("小安美妝"));
    expect(await say(user, again.invite!.code)).toContain(text.reply.linked("小安美妝"));
    expect((await fanOf(user)).contact_points.map((c) => c.value).toSorted()).toEqual([user, email].toSorted());
    expect(await confirmEntry(link, admin, "phone")).toMatchObject({ ok: true, invite: null });
  });

  it("合併過的 LINE 對話被刪掉，同一組代碼也不能再用；加 LINE 時看到的同意內容有留下來", async () => {
    const page = await linePage();
    const { invite, email } = await byEmail(page);
    const user = lineUser();
    await say(user, invite!.code);
    const { data: entry } = await admin.from("page_entries").select("consent_text, line_consent_text").eq("email", email).single();
    expect(entry!.line_consent_text).toContain(text.offerConsent("小安美妝"));
    expect(entry!.consent_text).not.toContain(text.offerConsent("小安美妝"));
    await admin.from("contacts").delete().eq("external_user_id", user);
    const other = lineUser();
    expect(await say(other, invite!.code)).toContain(text.reply.linkFailed("小安美妝"));
    expect((await fanOf(other)).contact_points.map((c) => c.kind)).toEqual(["line"]);
  });

  it("這個 LINE 已經和別的信箱是同一位：不合併，兩位都留著", async () => {
    const page = await linePage();
    const [x, y] = [await byEmail(page), await byEmail(page)];
    const user = lineUser();
    await say(user, x.invite!.code);
    const mine = await fanOf(user);
    await say(user, y.invite!.code);
    expect((await fanOf(user)).id).toBe(mine.id);
    const { data } = await admin.from("contact_points").select("person_id").eq("workspace_id", a.workspaceId).in("value", [x.email, y.email]);
    expect(new Set(data!.map((c) => c.person_id)).size).toBe(2);
  });

  it("兩位在同一個抽獎都得過獎：紀錄不動，不合併", async () => {
    const page = await linePage();
    const user = lineUser();
    await say(user, (await start(page)).code);
    const lineFan = (await fanOf(user)).id;
    const { invite, email } = await byEmail(page);
    const { data: point } = await admin.from("contact_points").select("person_id").eq("value", email).single();
    const draw = { id: crypto.randomUUID(), workspace_id: a.workspaceId, page_id: page.id, kind: "first", requested: 2, pool: 2, prize: "x", rules: "x", winner_tag: "得獎" };
    expect((await admin.from("page_draws").insert(draw as never)).error).toBeNull();
    expect((await admin.from("page_draw_winners").insert([lineFan, point!.person_id].map((person_id, i) => ({ workspace_id: a.workspaceId, draw_id: draw.id, page_id: page.id, person_id, position: i + 1 })))).error).toBeNull();
    await say(user, invite!.code);
    expect((await fanOf(user)).id).toBe(lineFan);
  });

  it("封鎖或退出之後重新拿代碼傳來，等於重新同意；拿代碼之後才退出的，以退出為準", async () => {
    const page = await linePage();
    const user = lineUser();
    await say(user, "嗨");
    const id = (await fanOf(user)).id;
    const quit = (at: number) => admin.from("contact_points").update({ opted_out_at: new Date(at).toISOString() }).eq("person_id", id);
    await quit(Date.now() - 60_000);
    await say(user, (await start(page)).code);
    expect((await fanOf(user)).contact_points[0].opted_out_at).toBeNull();
    const next = await start(await linePage());
    await quit(Date.now() + 60_000);
    await say(user, next.code);
    expect((await fanOf(user)).contact_points[0].opted_out_at).not.toBeNull();
  });
});

describe("商家的設定", () => {
  const save = (page: Page, lineChannelId: string | null) => savePageAction({ id: page.id, title: page.title, locale: "zh-TW", content: content(), tags: [], endsAt: null, lineChannelId });

  it("只能選自己連好的官方帳號；移除或中斷後自動退回 Email", async () => {
    const page = await newPage(a.workspaceId);
    const theirs = await lineChannel(b.workspaceId);
    expect(await save(page, theirs.id)).toEqual(expect.objectContaining({ error: t.editor.wayGone }));
    const own = await lineChannel(a.workspaceId);
    expect(await save(page, own.id)).toMatchObject({ ok: true });
    const shown = async () => (await getPublicPage(admin, page.slug))!.page.line;
    expect(await shown()).toBe(true);
    await admin.from("channels").update({ status: "error" }).eq("id", own.id);
    expect(await shown()).toBe(false);
    const { data: now } = await admin.from("activity_pages").select("*").eq("id", page.id).single();
    expect(await startLineEntry({ slug: page.slug, revision: now!.updated_at, picks: [0] }, { db: admin, ip: randomIp() })).toEqual({ ok: false, error: "stale" });
    await admin.from("channels").delete().eq("id", own.id);
    expect(await shown()).toBe(false);
    expect(await join((await admin.from("activity_pages").select("*").eq("id", page.id).single()).data!)).toBeTruthy();
  });

  it("只有一個官方帳號時，新活動直接用它", async () => {
    const { id } = await fromTemplateAction({ kind: "claim", topic: "", gift: "" });
    expect((await admin.from("activity_pages").select("line_channel_id").eq("id", id!).single()).data!.line_channel_id).toBe(channel.id);
  });
});
