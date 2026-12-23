import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { deletePageAction, drawWinnersAction, savePageAction, setPageStatusAction } from "@/app/actions/pages";
import { t } from "@/i18n/app";
import type { Json } from "@/lib/database.types";
import { deadlineText } from "@/lib/pages/deadline";
import type { PageDraft } from "@/components/pages/page-editor";
import { starterPage } from "@/content/starters";
import { sample, switchKind } from "@/lib/pages/draft";
import { confirmEntry, getPublicPage, submitEntry } from "@/lib/pages/entries";
import { loadDraws, winnerContact } from "@/lib/pages/lists";
import { PAGE_KINDS, pageContentSchema, quizResult, resolveAnswers, tidyContent } from "@/lib/pages/types";
import { address, admin, closePage as close, content, join, mails, newPage, randomIp, removeTenant, send, submit, tenant, type Tenant } from "./helpers/db";

// AC07：測驗、抽獎、限時領取三種玩法。

const signedIn = vi.hoisted(() => ({ as: null as unknown }));
vi.mock("@/lib/auth", () => ({ requireContext: async () => signedIn.as }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

let a: Tenant;
let b: Tenant;
beforeAll(async () => {
  [a, b] = await Promise.all([tenant(), tenant()]);
  signedIn.as = a.ctx;
});
afterAll(async () => {
  await removeTenant(a);
  await removeTenant(b);
});

const soon = () => new Date(Date.now() + 3600_000).toISOString();
const json = (value: unknown) => value as NonNullable<Json>;
const QUIZ = {
  kind: "quiz",
  questions: [0, 1, 2].map((n) => ({ prompt: `第${n}題`, options: [{ label: "甲", tag: "不該出現", result: 0 }, { label: "乙", result: 1 }] })),
  results: [{ title: "探險派", body: "你愛新鮮", tag: "淺焙" }, { title: "沉穩派", body: "你愛踏實", tag: "深焙" }],
};
const drawPage = (patch: object = {}, workspace = a.workspaceId) =>
  newPage(workspace, { title: "週年抽獎", content: json(content({ kind: "draw", rules: "每人一次", winners: 3 })), ends_at: soon(), ...patch });
const draw = (page: string, after: string | null = null, id = randomUUID()) => drawWinnersAction({ page, draw: id, after });
const lastDraw = async (page: string) => (await loadDraws(a.client, a.workspaceId, page)).draws.at(-1)!.id;

describe("內容格式", () => {
  it("三種玩法的範例都能直接存；缺少必要內容會說明", () => {
    for (const kind of PAGE_KINDS) expect(pageContentSchema.safeParse(sample(kind, "小安").content).success, kind).toBe(true);
    const message = (patch: object) => pageContentSchema.safeParse({ ...sample("quiz", "小安").content, ...patch }).error?.issues[0].message;
    expect(message({ results: [] })).toBe(t.pageErrors.fewResults);
    expect(message({ questions: [] })).toBe(t.pageErrors.quizQuestion);
    expect(message({ questions: [{ prompt: "?", options: [{ label: "甲", result: 3 }, { label: "乙", result: 0 }] }] })).toBe(t.pageErrors.badResult);
    expect(message({ kind: "draw", rules: "  " })).toBe(t.pageErrors.required(t.editor.rules));
    expect(message({ kind: "draw", rules: "有", winners: 0 })).toBe(t.pageErrors.badWinners);
    expect(message({ kind: "draw", rules: "有", winners: Number.NaN })).toBe(t.pageErrors.badWinners);
  });

  it("之前存的限時領取沒有新欄位，照樣讀得出來", () => {
    const old = { kind: "claim", theme: "leaf", organizer: "小安", intro: "嗨", questions: [{ prompt: "?", options: [{ label: "甲", tag: "" }, { label: "乙", tag: "" }] }], giftName: "教學", thanks: "謝", giftUrl: "" };
    expect(pageContentSchema.parse(old)).toMatchObject({ results: [], rules: "", winners: 1 });
  });

  it("測驗取最高分，同分取前面的；標籤只跟著結果走", () => {
    const quiz = content(QUIZ);
    expect(quizResult([[0, 1], [0, 1]], [1, 1], 2)).toBe(1);
    expect(quizResult([[0, 1], [0, 1]], [1, 0], 2)).toBe(0);
    expect(resolveAnswers(quiz, [1, 1, 0])).toEqual({
      answers: [...[1, 1, 0].map((pick, n) => ({ question: `第${n}題`, answer: "甲乙"[pick] })), { question: "測驗結果", answer: "沉穩派" }],
      tags: ["深焙"],
    });
  });

  const newDraft = (organizer: string): PageDraft => ({ id: "a", status: "draft", locale: "zh-TW", tags: "", endsAt: "", url: "", lineChannelId: "", searchListed: false, ...sample("claim", organizer) });

  it("換玩法：沒改過就換成新範例，改過就保留寫好的字並補上缺的部分", () => {
    // 抽獎自動帶的 7 天截止，換成別的玩法就拿掉；從首頁那句話做的草稿也整份換掉
    const raffle = starterPage({ who: "skin", kind: "draw", gift: "旅行保養組" }, "小安");
    const claim = switchKind({ ...newDraft("小安"), title: raffle.title, content: raffle.content, endsAt: "2026-12-30T23:59" }, "claim");
    expect(claim).toMatchObject({ endsAt: "", title: "換季保養清單，送給你", content: { kind: "claim", rules: "", giftName: "換季保養清單" } });
    expect(switchKind(claim, "draw").endsAt).toMatch(/^\d{4}-\d{2}-\d{2}T23:59$/);

    // 禮物是自己寫的，換玩法不能把它換掉
    const own = starterPage({ who: "skin", kind: "claim", gift: "自製小卡" }, "小安");
    expect(switchKind({ ...newDraft("小安"), title: own.title, content: own.content }, "quiz").content.giftName).toBe("自製小卡");

    const fresh = switchKind(newDraft("小安"), "quiz");
    expect(fresh.title).toBe(t.editor.samples.quiz.title);
    expect(switchKind(fresh, "claim")).toEqual(newDraft("小安"));
    const edited = { ...newDraft("小安"), title: "我的活動" };
    const quiz = switchKind(edited, "quiz");
    expect(quiz.title).toBe("我的活動");
    expect(quiz.content.questions[0].prompt).toBe(edited.content.questions[0].prompt);
    for (const kind of PAGE_KINDS) expect(pageContentSchema.safeParse(switchKind(edited, kind).content).success, kind).toBe(true);
  });

  it("截止時間固定用台灣時間，跨日也正確", () => {
    expect(deadlineText("2026-12-31T16:30:00Z", "zh-TW")).toBe("1 月 1 日 00:30（台灣時間）");
    expect(deadlineText("2026-12-31T15:59:00Z", "en")).toBe("31 Dec, 23:59 (Taiwan time)");
  });
});

describe("測驗", () => {
  it("玩完進名單，貼上結果的標籤並記錄結果；公開內容不含標籤", async () => {
    const page = await newPage(a.workspaceId, { content: json(content(QUIZ)) });
    const publicPage = JSON.stringify(await getPublicPage(admin, page.slug));
    expect(publicPage).toContain("探險派");
    for (const secret of ["淺焙", "深焙", "不該出現", "gift.example.com"]) expect(publicPage).not.toContain(secret);
    const person = await join(page, address(), [1, 0, 1]);
    const { data } = await a.client.from("people").select("tags, page_entries (answers)").eq("id", person).single();
    expect(data!.tags).toEqual(["深焙"]);
    expect(data!.page_entries[0].answers).toContainEqual({ question: "測驗結果", answer: "沉穩派" });
  });
});

describe("限時領取", () => {
  it("截止前能玩，截止後不能再參加", async () => {
    const page = await newPage(a.workspaceId, { ends_at: soon() });
    await join(page);
    await close(page.id);
    const now = await admin.from("activity_pages").select("updated_at").eq("id", page.id).single();
    const late = await submitEntry({ slug: page.slug, revision: now.data!.updated_at, picks: [0], email: address(), consent: true, website: "" }, { db: admin, send, ip: randomIp() });
    expect(late).toEqual({ ok: false, error: "ended" });
    expect((await getPublicPage(admin, page.slug))!.open).toBe(false);
  });
});

describe("抽獎", () => {
  it("粉絲看得到主辦人、規則、名額與截止時間；信裡說明要在截止前確認", async () => {
    const page = await drawPage();
    const found = await getPublicPage(admin, page.slug);
    expect(found!.page).toMatchObject({ organizer: "小安美妝", kind: "draw", draw: { rules: "每人一次", winners: 3 } });
    expect(Date.parse(found!.page.endsAt!)).toBe(Date.parse(page.ends_at!));
    const { link } = await submit(page);
    expect(mails.at(-1)!.subject).toContain("確認參加");
    expect(mails.at(-1)!.text).toContain(deadlineText(page.ends_at!, "zh-TW"));
    // 登記完成還沒有東西可以領，範例換過來時留下的禮物連結不能給出去。
    expect(await confirmEntry(link, admin)).toMatchObject({ ok: true, gift: { giftUrl: "" } });
  });

  it("沒有截止時間不能上線", async () => {
    const page = await drawPage({ ends_at: null, status: "draft" });
    expect(await setPageStatusAction(page.id, "live")).toMatchObject({ error: t.editor.drawNeedsEnd });
    const claim = await newPage(a.workspaceId, { status: "draft" });
    expect((await setPageStatusAction(claim.id, "live")).ok).toBe(true);
  });

  it("截止前不能抽；截止後才點驗證信的不登記", async () => {
    const page = await drawPage();
    await join(page);
    const { link, email } = await submit(page);
    expect((await draw(page.id)).error).toBe(t.draw.errors.not_ended);
    await close(page.id);
    expect(await confirmEntry(link, admin)).toEqual({ ok: false, error: "closed" });
    const { count } = await admin.from("contact_points").select("id", { count: "exact", head: true }).eq("value", email);
    expect(count).toBe(0);
  });

  it("不重複抽到同一人，留下紀錄與標籤；補抽只從剩下的人裡抽，抽完就沒有了", async () => {
    const page = await drawPage();
    const people = [];
    const emails = Array.from({ length: 5 }, address);
    for (const email of emails) people.push(await join(page, email));
    await close(page.id);
    expect((await draw(page.id, randomUUID())).error).toBe(t.draw.errors.changed);
    expect((await draw(page.id)).ok).toBe(true);
    expect((await draw(page.id)).error).toBe(t.draw.errors.changed);
    expect((await draw(page.id, await lastDraw(page.id))).ok).toBe(true);
    expect((await draw(page.id, await lastDraw(page.id))).ok).toBe(true);
    expect((await draw(page.id, await lastDraw(page.id))).error).toBe(t.draw.errors.empty);

    const { pool, draws } = await loadDraws(a.client, a.workspaceId, page.id);
    expect(pool).toBe(0);
    expect(draws.map((d) => [d.kind, d.pool, d.winners.length])).toEqual([["first", 5, 3], ["extra", 2, 1], ["extra", 1, 1]]);
    const winners = draws.flatMap((d) => d.winners.map((w) => w.person!.email));
    expect(new Set(winners)).toEqual(new Set(emails));
    const { data } = await admin.from("people").select("tags").in("id", people);
    for (const { tags } of data!) expect(tags).toContain("得獎：週年抽獎");
    const { data: record } = await a.client.from("page_draws").select("rules, prize, drawn_by").eq("page_id", page.id).eq("kind", "first").single();
    expect(record).toEqual({ rules: "每人一次", prize: "底妝教學", drawn_by: a.userId });
  });

  it("同時按很多次只抽一次；同一個編號重送不會多抽", async () => {
    const page = await drawPage();
    for (let i = 0; i < 6; i++) await join(page);
    await close(page.id);
    const id = randomUUID();
    const results = await Promise.all([...Array.from({ length: 5 }, () => draw(page.id)), draw(page.id, null, id), draw(page.id, null, id)]);
    expect(results.some((r) => r.ok)).toBe(true);
    const { count } = await admin.from("page_draw_winners").select("id", { count: "exact", head: true }).eq("page_id", page.id);
    expect(count).toBe(3);
    // 兩位成員同時補抽，編號不同，也只能成功一次。
    const seen = await lastDraw(page.id);
    const extras = await Promise.all([draw(page.id, seen), draw(page.id, seen)]);
    expect(extras.map((r) => r.ok ?? false).sort()).toEqual([false, true]);
    const again = await admin.from("page_draw_winners").select("id", { count: "exact", head: true }).eq("page_id", page.id);
    expect(again.count).toBe(4);
  });

  it("每個人機會大致相同", async () => {
    const page = await drawPage({ content: json(content({ kind: "draw", rules: "每人一次", winners: 1 })) });
    const people = [await join(page), await join(page)];
    await close(page.id);
    let first = 0;
    for (let i = 0; i < 60; i++) {
      await draw(page.id);
      const { data } = await admin.from("page_draw_winners").select("person_id").eq("page_id", page.id).single();
      if (data!.person_id === people[0]) first += 1;
      await admin.from("page_draws").delete().eq("page_id", page.id).throwOnError();
    }
    // 兩人各一半；低於 12 或高於 48 的機率小於百萬分之一。
    expect(first).toBeGreaterThan(11);
    expect(first).toBeLessThan(49);
  });

  it("得獎的人刪除資料後，紀錄還在但看不出是誰", async () => {
    const page = await drawPage();
    const person = await join(page);
    await close(page.id);
    await draw(page.id);
    await admin.rpc("delete_person", { p_workspace: a.workspaceId, p_person: person }).throwOnError();
    const { draws } = await loadDraws(a.client, a.workspaceId, page.id);
    expect(draws[0].winners).toEqual([expect.objectContaining({ position: 1, person: null })]);
  });

  it("上線後不能換玩法；抽過獎不能改截止時間或重新上線，直接改資料庫也一樣", async () => {
    const page = await drawPage();
    await join(page);
    const input = { id: page.id, title: page.title, locale: "zh-TW" as const, tags: [], endsAt: page.ends_at };
    expect((await savePageAction({ ...input, content: content() })).error).toBe(t.editor.kindLocked);
    await close(page.id);
    await draw(page.id);
    const drawContent = { ...pageContentSchema.parse(page.content), intro: "謝謝大家參加" };
    expect((await savePageAction({ ...input, content: drawContent, endsAt: soon() })).error).toBe(t.editor.drawnLocked);
    expect((await a.client.from("activity_pages").update({ ends_at: soon() }).eq("id", page.id)).error?.message).toContain("already_drawn");
    const { data } = await admin.from("activity_pages").select("ends_at").eq("id", page.id).single();
    const same = { ...input, endsAt: data!.ends_at };
    expect((await savePageAction({ ...same, content: { ...drawContent, rules: "改過的規則" } })).error).toBe(t.editor.drawTermsLocked);
    expect((await savePageAction({ ...same, content: drawContent })).ok).toBe(true);
  });

  it("別的商家不能抽、看不到紀錄；成員也不能竄改或刪除紀錄", async () => {
    const page = await drawPage();
    await join(page);
    await close(page.id);
    signedIn.as = b.ctx;
    expect((await draw(page.id)).error).toBe(t.draw.errors.not_found);
    signedIn.as = a.ctx;
    await draw(page.id);
    expect((await loadDraws(b.client, a.workspaceId, page.id))).toEqual({ pool: 0, draws: [] });
    expect((await a.client.from("page_draws").delete().eq("page_id", page.id)).error).not.toBeNull();
    expect((await a.client.from("page_draw_winners").delete().eq("page_id", page.id)).error).not.toBeNull();
    const rpc = await a.client.rpc("draw_winners", { p_workspace: a.workspaceId, p_page: page.id, p_draw: randomUUID(), p_user: a.userId, p_after: randomUUID() });
    expect(rpc.error).not.toBeNull();
  });

  it("上線的抽獎不能清空截止時間、規則或主辦人，直接改資料庫也一樣；截止時間不能改到過去", async () => {
    const page = await drawPage();
    const update = async (patch: object) => (await a.client.from("activity_pages").update(patch).eq("id", page.id)).error?.message;
    expect(await update({ ends_at: null })).toContain("draw_incomplete");
    // 上線過就不能退回草稿，成員本來也沒有改狀態的權限。
    const back = await admin.from("activity_pages").update({ status: "draft" }).eq("id", page.id);
    expect(back.error?.message).toContain("no_draft");
    for (const key of ["rules", "organizer", "giftName"]) expect(await update({ content: { ...(page.content as object), [key]: " \n\t" } })).toContain("draw_incomplete");
    expect(await update({ ends_at: new Date(Date.now() - 1000).toISOString() })).toContain("draw_ends_past");
  });

  it("有人參加後，獎品、名額與規則鎖住，其他文字仍可以改", async () => {
    const page = await drawPage();
    const save = (patch: object) =>
      savePageAction({ id: page.id, title: page.title, locale: "zh-TW", tags: [], endsAt: page.ends_at, content: { ...content({ kind: "draw", rules: "每人一次", winners: 3 }), ...patch } });
    expect((await save({ winners: 5 })).ok).toBe(true);
    const { data: now } = await admin.from("activity_pages").select("slug, updated_at").eq("id", page.id).single().throwOnError();
    await submit(now!);
    for (const patch of [{ winners: 1 }, { rules: "改規則" }, { giftName: "換獎品" }]) expect((await save({ winners: 5, ...patch })).error).toBe(t.editor.drawTermsLocked);
    expect((await save({ winners: 5, intro: "新的開場白" })).ok).toBe(true);
  });

  it("抽過獎的活動不能刪除；整個商家刪除時照樣清乾淨", async () => {
    const c = await tenant();
    const page = await drawPage({}, c.workspaceId);
    await join(page);
    await close(page.id);
    signedIn.as = c.ctx;
    try {
      expect((await draw(page.id)).ok).toBe(true);
      expect((await deletePageAction(page.id)).error).toBe(t.editor.drawKept);
    } finally {
      signedIn.as = a.ctx;
      await removeTenant(c);
    }
    const { count } = await admin.from("page_draws").select("id", { count: "exact", head: true }).eq("page_id", page.id);
    expect(count).toBe(0);
  });

  it("同名活動的得獎標籤不同，之後改活動名稱也不影響", async () => {
    const pages = [await drawPage({ title: "每月抽獎" }), await drawPage({ title: "每月抽獎" })];
    const tags = [];
    for (const page of pages) {
      const person = await join(page);
      await close(page.id);
      await draw(page.id);
      await admin.from("activity_pages").update({ title: "改名" }).eq("id", page.id).throwOnError();
      const { draws } = await loadDraws(a.client, a.workspaceId, page.id);
      const { data } = await admin.from("people").select("tags").eq("id", person).single();
      expect(data!.tags).toContain(draws[0].winner_tag);
      tags.push(draws[0].winner_tag);
    }
    expect(new Set(tags).size).toBe(2);
  });

  it("開獎區先顯示參加這個活動用的信箱，退出後換成還能聯絡的", () => {
    const point = (value: string, opted_out_at: string | null = null) => ({ kind: "email", value, value_key: value, opted_out_at, contact_id: null });
    const page_entries = [{ email_key: "b@x.test" }];
    expect(winnerContact({ display_name: null, page_entries, contact_points: [point("a@x.test"), point("b@x.test")] }).email).toBe("b@x.test");
    expect(winnerContact({ display_name: null, page_entries, contact_points: [point("a@x.test"), point("b@x.test", "2026-01-01")] }).email).toBe("a@x.test");
  });

  it("換玩法後，上一種玩法沒填完的欄位不會讓活動存不了", () => {
    const half = { ...content(QUIZ), kind: "draw" as const, rules: "每人一次", giftUrl: "not a url", results: [{ title: "", body: "", tag: "" }] };
    expect(pageContentSchema.safeParse(half).success).toBe(false);
    expect(pageContentSchema.safeParse(tidyContent(half)).success).toBe(true);
    expect(pageContentSchema.safeParse(tidyContent({ ...half, kind: "claim", giftUrl: "", winners: Number.NaN })).success).toBe(true);
  });
});
