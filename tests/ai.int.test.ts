import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { tryAiAction } from "@/app/actions/ai";
import { fromTemplateAction, makePageAction, rewriteTextAction } from "@/app/actions/page-ai";
import { savePageAction, setPageStatusAction } from "@/app/actions/pages";
import { t } from "@/i18n/app";
import { askClaude, type AiRequest } from "@/lib/ai/claude";
import { shapePage } from "@/lib/ai/page";
import { generateAiReply } from "@/lib/ai/reply";
import { getPublicPage } from "@/lib/pages/entries";
import { endOfTaipeiDay, sample } from "@/lib/pages/draft";
import { fillTemplate } from "@/lib/pages/template";
import { findBlanks, findText, listTexts, setText } from "@/lib/pages/texts";
import { PAGE_KINDS, pageContentSchema, toPublicPage, type PageContent } from "@/lib/pages/types";
import { monthKey, PAGE_AI_MONTHLY } from "@/lib/plans";
import { getMonthlyUsage } from "@/lib/usage";
import { admin, removeTenant, sql, tenant, type Tenant } from "./helpers/db";
import { PAGE, startFakeClaude, type FakeAnswer, type FakeBody } from "./helpers/fake-claude.mjs";

// 一句話做活動（AC03）、點哪句改哪句（AC04）、AI 不能用時的範本（AC05）、AI 費用總閘（AC17）。

const signedIn = vi.hoisted(() => ({ as: null as unknown }));
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; text: string }[], broken: false }));
vi.mock("@/lib/auth", () => ({ requireContext: async () => signedIn.as }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/email/send", async (original) => ({
  ...(await original<typeof import("@/lib/email/send")>()),
  mailReady: () => true,
  sendEmail: async (email: { to: string; subject: string; text: string }) => {
    if (mail.broken) throw new Error("寄不出去");
    mail.sent.push(email);
  },
}));

let a: Tenant;
let b: Tenant;
let fake: Awaited<ReturnType<typeof startFakeClaude>>;
let answer: ((body: FakeBody, count: number) => FakeAnswer | Promise<FakeAnswer>) | null = null;
const normal = (body: FakeBody): FakeAnswer => {
  const fields = body.output_config?.format?.schema?.properties ?? {};
  return { json: fields.questions ? PAGE : fields.text ? { text: "改好的字" } : { topic: "general", sources: [], complete: false, wants_human: false, reply: "好" } };
};

/** 其他測試檔也會同時用到 AI 費用表，所以這裡用自己的月份 */
const month = vi.hoisted(() => ({ value: "" }));
vi.mock("@/lib/plans", async (original) => {
  const real = await original<typeof import("@/lib/plans")>();
  return { ...real, monthKey: (now?: Date) => month.value || real.monthKey(now) };
});

beforeAll(async () => {
  [a, b] = await Promise.all([tenant("小安咖啡"), tenant()]);
  signedIn.as = a.ctx;
  fake = await startFakeClaude({ answer: (body, count) => (answer ?? normal)(body, count) });
});
afterAll(async () => {
  await sql((db) => db.query("delete from public.ai_budget where month < '1100-01-01'"));
  await fake.close();
  await removeTenant(a);
  await removeTenant(b);
});
beforeEach(() => {
  month.value = `${1000 + Math.floor(Math.random() * 90)}-${String(1 + Math.floor(Math.random() * 12)).padStart(2, "0")}-01`;
  answer = null;
  mail.sent.length = 0;
  mail.broken = false;
  fake.requests.length = 0;
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("AI_BASE_URL", fake.url);
  vi.stubEnv("AI_MONTHLY_LIMIT_USD", "");
  vi.stubEnv("APP_URL", "https://liaoshu.test");
  vi.spyOn(console, "error").mockImplementation(() => {});
  return sql((db) => db.query("delete from public.ai_budget where month = $1", [month.value])).then(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const spent = async () => Number((await admin.from("ai_budget").select("spent_microusd").eq("month", month.value).maybeSingle()).data?.spent_microusd ?? 0);
const logs = async (workspace = a.workspaceId) => (await admin.from("ai_usage_log").select("*").eq("workspace_id", workspace).order("id")).data!;
const load = async (id: string) => (await admin.from("activity_pages").select("*").eq("id", id).single()).data!;
const caller = () => ({ db: admin, workspaceId: a.workspaceId });
const request = (patch: Partial<AiRequest<string>> = {}): AiRequest<string> => ({
  feature: "rewrite",
  timeoutMs: 5000,
  params: { model: "claude-sonnet-5-5", max_tokens: 1000, messages: [{ role: "user", content: "嗨" }] },
  read: (text) => text,
  ...patch,
});

describe("AI 費用總閘", () => {
  it("記下實際費用與用量；金鑰只送到指定的網址", async () => {
    answer = () => ({ text: "好", usage: { input_tokens: 1000, output_tokens: 500 } });
    const before = (await logs()).length;
    expect(await askClaude(caller(), request())).toEqual({ ok: true, value: "好" });
    // Sonnet：1000 × 2 ＋ 500 × 10 ＝ 7000（百萬分之一美元）
    expect(await spent()).toBe(7000);
    expect((await logs()).slice(before)).toMatchObject([{ feature: "rewrite", outcome: "ok", cost_microusd: 7000, input_tokens: 1000, output_tokens: 500, simulated: false }]);
    expect(fake.requests[0].headers.authorization).toBe("Bearer test-key");
  });

  it("同時大量請求也不會超過上限", async () => {
    vi.stubEnv("AI_MONTHLY_LIMIT_USD", "0.05");
    answer = () => ({ text: "好", delay: 100, usage: { input_tokens: 100, output_tokens: 1000 } });
    const results = await Promise.all(Array.from({ length: 40 }, () => askClaude(caller(), request())));
    const ok = results.filter((r) => r.ok).length;
    expect(ok).toBeGreaterThan(0);
    expect(ok).toBeLessThan(40);
    expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.reason === "budget")).toBe(true);
    expect(fake.requests).toHaveLength(ok);
    expect(await spent()).toBeLessThanOrEqual(50_000);
  });

  it("做活動與改字用到七成就停，剩下的留給私訊自動回覆", async () => {
    vi.stubEnv("AI_MONTHLY_LIMIT_USD", "0.1");
    await admin.from("ai_budget").insert({ month: month.value, spent_microusd: 65_000 });
    for (const feature of ["page", "rewrite"] as const) expect(await askClaude(caller(), request({ feature }))).toEqual({ ok: false, reason: "budget" });
    expect((await askClaude(caller(), request({ feature: "reply" }))).ok).toBe(true);
  });

  it("用到八成時通知平台管理員，一個月只通知一次；寄失敗下次再試", async () => {
    await admin.from("platform_admins").insert({ user_id: a.userId });
    vi.stubEnv("AI_MONTHLY_LIMIT_USD", "0.1");
    answer = () => ({ text: "好", usage: { input_tokens: 0, output_tokens: 4100 } });
    const mine = () => mail.sent.filter((m) => m.to === a.email);
    const ask = () => askClaude(caller(), request({ feature: "reply" }));
    await ask();
    expect(mine()).toHaveLength(0);
    mail.broken = true;
    await ask();
    mail.broken = false;
    expect(mine()).toHaveLength(0);
    answer = () => ({ text: "好", usage: { input_tokens: 0, output_tokens: 1 } });
    await ask();
    await ask();
    expect(mine()).toHaveLength(1);
    expect(mine()[0].text).toContain("https://liaoshu.test/admin");
    await admin.from("platform_admins").delete().eq("user_id", a.userId);
  });

  it("服務故障會再試一次，還是不行就不算錢；等太久用最壞情況計，也不重試", async () => {
    answer = (_, count) => (count === 1 ? { status: 529 } : { text: "好" });
    expect(await askClaude(caller(), request())).toMatchObject({ ok: true });
    const first = await spent();
    answer = () => ({ status: 500 });
    expect(await askClaude(caller(), request())).toEqual({ ok: false, reason: "busy" });
    expect(await spent()).toBe(first);
    fake.requests.length = 0;
    answer = () => ({ text: "好", delay: 600 });
    expect(await askClaude(caller(), request({ timeoutMs: 200 }))).toEqual({ ok: false, reason: "timeout" });
    expect(fake.requests).toHaveLength(1);
    expect(await spent()).toBeGreaterThan(first);
    expect((await logs()).at(-1)).toMatchObject({ outcome: "timeout" });
  });

  it("設定值看不懂時停用 AI，不會變成沒有上限；沒有金鑰就不呼叫", async () => {
    vi.stubEnv("AI_MONTHLY_LIMIT_USD", "五十");
    expect(await askClaude(caller(), request())).toEqual({ ok: false, reason: "budget" });
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await askClaude(caller(), request())).toEqual({ ok: false, reason: "off" });
    expect(fake.requests).toHaveLength(0);
  });

  it("等 AI 的時候工作區被刪掉，費用照算", async () => {
    const gone = await tenant();
    answer = async () => {
      await removeTenant(gone);
      return { text: "好" };
    };
    expect(await askClaude({ db: admin, workspaceId: gone.workspaceId, channelId: randomUUID() }, request())).toMatchObject({ ok: true });
    expect(await spent()).toBe(7000);
  });

  it("客戶自己的連線看不到費用，也不能動額度", async () => {
    await askClaude(caller(), request());
    expect((await a.client.from("ai_budget").select("*")).data ?? []).toHaveLength(0);
    expect((await a.client.rpc("reserve_ai_budget", { p_month: month.value, p_amount: 1, p_limit: 1 })).error).not.toBeNull();
    expect((await a.client.rpc("finish_ai_call", { p_month: month.value, p_reserved: 9, p_actual: 0, p_warn: 1, p_log: null })).error).not.toBeNull();
    expect((await a.client.rpc("platform_admin_emails")).error).not.toBeNull();
  });
});

describe("AI 回覆私訊", () => {
  const input = { channelName: "測試店", persona: "", knowledge: "營業時間 10-18", history: [{ role: "user" as const, text: "幾點開" }] };
  it("預設用 Haiku，可以換模型；截斷、空白與不合格式的輸出都當成沒有結果", async () => {
    const good = { topic: "general", sources: ["營業時間 10-18"], complete: true, wants_human: false, reply: " 10 點開 " };
    answer = () => ({ json: good });
    expect(await generateAiReply(caller(), input)).toEqual({ ok: true, value: { text: "10 點開", handoff: false, topic: "general", complete: true, sources: ["營業時間 10-18"] } });
    expect(fake.requests[0].body.model).toBe("claude-haiku-5-5");
    vi.stubEnv("AI_MODEL", "claude-sonnet-5-5");
    await generateAiReply(caller(), input);
    expect(fake.requests[1].body.model).toBe("claude-sonnet-5-5");
    for (const bad of [{ text: '{"reply": "我們' }, { json: { ...good, reply: "  " } }, { json: { ...good, topic: "別的" } }, { json: good, stop_reason: "max_tokens" }]) {
      answer = () => bad;
      expect(await generateAiReply(caller(), input)).toEqual({ ok: false, reason: "empty" });
      expect((await logs()).at(-1)).toMatchObject({ outcome: "empty" });
    }
  });
});

describe("一句話做活動", () => {
  it("存成草稿，外人打不開；沒填的地方補好才能上線", async () => {
    const { id, error } = await makePageAction("我教手沖咖啡，想做測驗送沖煮筆記");
    expect(error).toBeUndefined();
    const page = await load(id!);
    expect(page).toMatchObject({ status: "draft", title: PAGE.title, workspace_id: a.workspaceId, locale: "zh-TW" });
    const content = pageContentSchema.parse(page.content);
    expect(content).toMatchObject({ kind: "quiz", organizer: "小安咖啡", theme: "persimmon" });
    expect(await getPublicPage(admin, page.slug)).toBeNull();
    expect(fake.requests[0].body.messages[0].content).toContain("我教手沖咖啡");

    const blocked = await setPageStatusAction(id!, "live");
    expect(blocked.error).toContain("折扣碼");
    expect((await load(id!)).status).toBe("draft");
    const input = { id: id!, title: page.title, locale: "zh-TW" as const, tags: [], endsAt: null };
    const filled = setText({ title: page.title, content }, "thanks", "點下面的按鈕就能打開筆記。");
    expect((await savePageAction({ ...input, content: filled.content })).ok).toBe(true);
    expect((await setPageStatusAction(id!, "live")).ok).toBe(true);
    expect(await getPublicPage(admin, page.slug)).not.toBeNull();
    // 上線後也不能把沒填完的內容存進去
    expect((await savePageAction({ ...input, content })).error).toContain("折扣碼");
    expect(pageContentSchema.parse((await load(id!)).content).thanks).toBe("點下面的按鈕就能打開筆記。");
  });

  it("檢查完到上線之間內容又被改過，就不上線", async () => {
    const { id } = await makePageAction("我教手沖咖啡，想做測驗送沖煮筆記");
    const page = await load(id!);
    const blank = pageContentSchema.parse(page.content);
    const { content } = setText({ title: page.title, content: blank }, "thanks", "點下面的按鈕。");
    await admin.from("activity_pages").update({ content }).eq("id", id!);
    // 另一個分頁剛好在檢查之後，把還有【填】的內容存進來
    const real = globalThis.fetch;
    let raced = false;
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      const response = await real(url, init);
      if (!raced && String(url).includes("/activity_pages?select=title")) {
        raced = true;
        await admin.from("activity_pages").update({ content: blank }).eq("id", id!);
      }
      return response;
    });
    const result = await setPageStatusAction(id!, "live");
    vi.unstubAllGlobals();
    expect(raced).toBe(true);
    expect(result.error).toBeTruthy();
    expect((await load(id!)).status).toBe("draft");
  });

  it("看不懂或不能做的需求會說明，不會建立活動，也不算次數", async () => {
    const used = async () => (await getMonthlyUsage(admin, a.workspaceId)).pageAi;
    const usedBefore = await used();
    const count = async () => (await admin.from("activity_pages").select("id").eq("workspace_id", a.workspaceId)).data!.length;
    const before = await count();
    for (const status of ["unclear", "not_allowed"] as const) {
      answer = () => ({ json: { ...PAGE, status } });
      expect(await makePageAction("嗯嗯嗯嗯")).toEqual({ error: t.start.errors[status] });
    }
    expect((await makePageAction("嗨")).error).toBe(t.start.errors.short);
    // 活動沒有存成功也一樣退回
    answer = null;
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", (url: string | URL | Request, init?: RequestInit) =>
      init?.method === "POST" && String(url).includes("/activity_pages") ? Promise.resolve(Response.json({ message: "壞了" }, { status: 500 })) : real(url, init),
    );
    const unsaved = await makePageAction("我教手沖咖啡，想送沖煮筆記");
    vi.unstubAllGlobals();
    expect(unsaved).toEqual({ error: t.start.errors.save });
    expect(await used()).toBe(usedBefore);
    expect(await count()).toBe(before);
  });

  it("AI 故障、輸出不能用、額度用完時都帶去用範本，次數只算有結果的", async () => {
    signedIn.as = b.ctx;
    const used = async () => (await getMonthlyUsage(admin, b.workspaceId)).pageAi;
    answer = () => ({ status: 500 });
    expect(await makePageAction("送新粉絲折扣券")).toEqual({ error: t.start.errors.failed, fallback: true });
    answer = () => ({ json: { ...PAGE, questions: [] } });
    expect(await makePageAction("送新粉絲折扣券")).toEqual({ error: t.start.errors.failed, fallback: true });
    expect(await used()).toBe(0);
    vi.stubEnv("AI_MONTHLY_LIMIT_USD", "0.000001");
    expect(await makePageAction("送新粉絲折扣券")).toEqual({ error: t.start.errors.budget, fallback: true });
    vi.stubEnv("AI_MONTHLY_LIMIT_USD", "");
    answer = null;
    await admin.from("usage_counters").upsert({ workspace_id: b.workspaceId, month: monthKey(), kind: "page_ai", count: PAGE_AI_MONTHLY - 1 });
    const both = await Promise.all([makePageAction("送新粉絲折扣券"), makePageAction("送新粉絲折扣券")]);
    expect(both.filter((r) => r.id)).toHaveLength(1);
    expect(both.find((r) => !r.id)).toEqual({ error: t.start.errors.quota(PAGE_AI_MONTHLY), fallback: true });
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect((await makePageAction("送新粉絲折扣券")).error).toBe(t.start.errors.off);
    signedIn.as = a.ctx;
  });

  it("整理模型的輸出：太長截在句子結尾、多的拿掉、對不上的拉回範圍、日期不合理就換掉", () => {
    const now = new Date("2026-12-23T04:00:00Z");
    const made = {
      ...PAGE,
      kind: "draw" as const,
      intro: `${"很長的開場白。".repeat(60)}`,
      questions: Array.from({ length: 6 }, () => ({ prompt: "喜歡哪個？", options: Array.from({ length: 6 }, (_, i) => ({ label: `選項${i}${"長".repeat(60)}`, tag: "標".repeat(50), result: 9 })) })),
      rules: "每人一次機會",
      winners: 999,
      endsOn: "2020-01-01",
    };
    const page = shapePage(made as never, "小安", now)!;
    expect(page.content.intro.length).toBeLessThanOrEqual(300);
    expect(page.content.intro.endsWith("。")).toBe(true);
    expect(page.content.questions).toHaveLength(3);
    expect(page.content.questions[0].options).toHaveLength(4);
    expect(page.content.questions[0].options[0]).toMatchObject({ result: 0 });
    expect(page.content.winners).toBe(100);
    expect(page.endsAt).toBe("2026-12-30T15:59:00.000Z");
    expect(shapePage({ ...made, endsOn: "2027-01-05" } as never, "小安", now)!.endsAt).toBe("2027-01-05T15:59:00.000Z");
    expect(shapePage({ ...PAGE, endsOn: "" } as never, "小安", now)!.endsAt).toBeNull();
    expect(shapePage({ ...PAGE, results: [] } as never, "小安", now)).toBeNull();
    const quiz = shapePage({ ...PAGE, questions: [{ prompt: "?", options: [{ label: "甲", tag: "x", result: -3 }, { label: "乙", tag: "x", result: 8 }] }] } as never, "小安", now)!;
    expect(quiz.content.questions[0].options.map((o) => [o.result, o.tag])).toEqual([[0, ""], [1, ""]]);
    expect(endOfTaipeiDay("2026-02-30")).toBeNull();
  });
});

describe("範本填空", () => {
  it("AI 關掉時照樣做好並上線；三種玩法都不留空白", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    for (const kind of PAGE_KINDS) {
      const { id } = await fromTemplateAction({ kind, topic: "手沖咖啡", gift: "沖煮筆記" });
      const page = await load(id!);
      expect(page.status).toBe("draft");
      expect(JSON.stringify(page.content)).toContain("沖煮筆記");
      expect((await setPageStatusAction(id!, "live")).ok, kind).toBe(true);
    }
    expect(fake.requests).toHaveLength(0);
  });

  it("清單裡的身分配自己寫的禮物：內容是那個身分的，禮物連結也存進去；抽獎不存連結", async () => {
    const url = "https://example.test/gift";
    const quiz = await load((await fromTemplateAction({ who: "skin", kind: "quiz", topic: "", gift: "自製小卡", giftUrl: url })).id!);
    expect(quiz).toMatchObject({ title: "你的肌膚今天想要什麼", content: { giftName: "自製小卡", giftUrl: url, theme: "berry" } });
    const draw = await load((await fromTemplateAction({ who: "fit", kind: "draw", topic: "", gift: "彈力帶組", giftUrl: url })).id!);
    expect(draw.content).toMatchObject({ giftUrl: "", winners: 3 });
    expect(draw.ends_at).toBeTruthy();
  });

  it("兩格都空就用範例；最長的字也不會超過限制", () => {
    for (const kind of PAGE_KINDS) {
      expect(fillTemplate(kind, { topic: " ", gift: "" }, "小安").content).toEqual(sample(kind, "小安").content);
      const long = fillTemplate(kind, { topic: "主".repeat(12), gift: "禮".repeat(24) }, "小安");
      expect(pageContentSchema.safeParse(long.content).success, kind).toBe(true);
      expect(long.title.length).toBeLessThanOrEqual(60);
    }
  });
});

describe("點哪句改哪句", () => {
  const pages = PAGE_KINDS.map((kind) => sample(kind, "小安"));

  it("粉絲看得到的每一段字都改得到，而且只有那一段變", () => {
    for (const page of pages) {
      const shown = toPublicPage({ slug: "x", locale: "zh-TW", updated_at: "", ends_at: null, line: false, ...page });
      const editable = new Set(listTexts(page).map((item) => item.value));
      for (const text of [shown.title, shown.organizer, shown.intro, shown.giftName, page.content.thanks, ...(shown.draw ? [shown.draw.rules] : []), ...shown.questions.flatMap((q) => [q.prompt, ...q.options]), ...(shown.quiz?.results.flatMap((r) => [r.title, r.body]) ?? [])]) {
        expect(editable.has(text), text).toBe(true);
      }
      for (const item of listTexts(page)) {
        const next = setText(page, item.key, "新的字");
        expect(findText(next, item.key)!.value).toBe("新的字");
        expect(setText(next, item.key, item.value)).toEqual(page);
        expect(listTexts(next).filter((other) => other.key !== item.key)).toEqual(listTexts(page).filter((other) => other.key !== item.key));
      }
    }
    expect(setText(pages[0], "questions.9.prompt", "x")).toBe(pages[0]);
    expect(setText(pages[0], "__proto__.x", "x")).toBe(pages[0]);
  });

  it("找得出還沒填的地方", () => {
    const page = setText(pages[0], "thanks", "輸入【填：折扣碼】，【填:期限】前有效");
    expect(findBlanks(page).map((blank) => [blank.key, blank.what])).toEqual([["thanks", "折扣碼"], ["thanks", "期限"]]);
    // 被切掉一半、沒寫要填什麼、半形括號、說明太長，都算還沒填
    for (const value of ["結帳輸入【填：折", "輸入【填：】", "輸入[填:折扣碼]", `輸入【填：${"很長的說明".repeat(12)}】`]) expect(findBlanks(setText(pages[0], "thanks", value))).toHaveLength(1);
  });

  it("請 AI 改一段：只回那一段，太長會截短；連結與不存在的位置不能改", async () => {
    const [page] = pages as { title: string; content: PageContent }[];
    expect(await rewriteTextAction({ key: "title", ask: "短一點", page })).toEqual({ text: "改好的字" });
    const { content } = fake.requests[0].body.messages[0];
    expect(content).toContain("短一點");
    expect(content).toContain(page.content.intro);
    answer = () => ({ json: { text: "很".repeat(200) } });
    expect((await rewriteTextAction({ key: "title", ask: "長一點", page })).text).toHaveLength(60);
    answer = null;
    const calls = fake.requests.length;
    for (const key of ["giftUrl", "questions.7.prompt", "kind"]) expect((await rewriteTextAction({ key, ask: "改", page })).error).toBe(t.editor.askErrors.failed);
    expect((await rewriteTextAction({ key: "title", ask: "  ", page })).error).toBe(t.editor.askErrors.empty);
    expect(fake.requests).toHaveLength(calls);
  });
});

describe("扮粉絲問一句", () => {
  const knowledge = "運費：滿 1,000 元免運，未滿收 80 元";
  const reply = (patch: object) => () => ({ json: { topic: "general", sources: [knowledge], complete: true, wants_human: false, reply: "滿 1,000 元就免運喔！", ...patch } });
  const channelOf = (who: Tenant) => sql(async (db) => (await db.query<{ id: string }>("insert into public.channels (workspace_id, platform, mode, external_id, name) values ($1, 'instagram', 'simulated', 'sim_' || gen_random_uuid(), '試問') returning id", [who.workspaceId])).rows[0].id);
  const ask = (channelId: string, question = "滿多少免運？", patch = {}) => tryAiAction({ channelId, question, persona: "", knowledge, handoff: [], ...patch });

  it("用還沒存的商家資料回答，並用和真的私訊同一套標準說會不會自動送出", async () => {
    const id = await channelOf(a);
    answer = reply({});
    expect(await ask(id)).toEqual({ answer: "滿 1,000 元就免運喔！", verdict: "auto" });
    expect(JSON.stringify(fake.requests[0])).toContain("未滿收 80 元");
    answer = reply({ reply: "滿 500 元就免運喔！" });
    expect(await ask(id)).toMatchObject({ verdict: "unsure" });
    answer = reply({});
    expect(await ask(id, "我想退款，滿多少免運？")).toMatchObject({ verdict: "sensitive" });
    answer = reply({ topic: "closing", reply: "" });
    expect(await ask(id, "謝謝")).toEqual({ answer: "", verdict: "closing" });
    // 模型說是道謝，其實還有別的意思：和真的私訊一樣留給真人看
    expect(await ask(id, "算了謝謝，下次不會再來了")).toEqual({ answer: "", verdict: "inbox" });
    // 沒有真的寫進設定，也沒有留下對話
    const { data } = await admin.from("channels").select("ai_knowledge, messages (id)").eq("id", id).single();
    expect(data).toEqual({ ai_knowledge: "", messages: [] });
  });

  it("找真人與轉真人關鍵字不用問 AI；別人的帳號問不了", async () => {
    const id = await channelOf(a);
    expect(await ask(id, "我要找真人客服")).toEqual({ answer: "", verdict: "human" });
    expect(await ask(id, "想問團購", { handoff: ["團購"] })).toEqual({ answer: "", verdict: "human" });
    expect(await ask(await channelOf(b))).toEqual({ error: t.ai.try.failed });
    expect(fake.requests).toHaveLength(0);
  });

  it("算在每月試問次數裡，不佔方案額度；用完、沒開通、AI 忙線都說得清楚，忙線不扣次數", async () => {
    const id = await channelOf(a);
    const used = async () => (await getMonthlyUsage(admin, a.workspaceId)) as { aiLive: number; aiSimulated: number };
    const before = await used();
    answer = reply({});
    await ask(id);
    expect(await used()).toEqual({ ...before, aiSimulated: before.aiSimulated + 1 });
    answer = () => ({ status: 529 }) as never;
    expect(await ask(id)).toEqual({ error: t.ai.try.failed });
    expect(await used()).toEqual({ ...before, aiSimulated: before.aiSimulated + 1 });
    // 內容不能用時 AI 已經收費，次數照算
    answer = reply({ reply: 1 });
    expect(await ask(id)).toEqual({ error: t.ai.try.failed });
    expect(await used()).toEqual({ ...before, aiSimulated: before.aiSimulated + 2 });
    vi.stubEnv("AI_MONTHLY_LIMIT_USD", "0.000001");
    expect(await ask(id)).toEqual({ error: t.ai.try.budget });
    vi.stubEnv("AI_MONTHLY_LIMIT_USD", "");
    await sql((db) => db.query("update public.usage_counters set count = 50 where workspace_id = $1 and kind = 'ai_simulated' and month = $2", [a.workspaceId, month.value]));
    expect(await ask(id)).toEqual({ error: t.ai.try.usedUp(50) });
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await ask(id)).toEqual({ error: t.ai.try.off });
  });
});
