import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteAnswerAction, saveAiSettingsAction, setAiPausedAction } from "@/app/actions/channels";
import { discardDraftAction, markHandledAction, sendAgentReplyAction, setNeedsHumanAction } from "@/app/actions/contacts";
import { t } from "@/i18n/app";
import { fanText } from "@/i18n/fan";
import { asksForHuman, grounded, harmlessClosing, learnable, sensitiveTopic } from "@/lib/ai/guard";
import { factsOf, type AiInput, type AiResult } from "@/lib/ai/reply";
import { deliverStale } from "@/lib/engine/deliver";
import { notifyWaiting } from "@/lib/notify";
import { ingestAndProcess, ingestEvents, processEvent, processEvents } from "@/lib/engine/process";
import { parseLineWebhook } from "@/lib/line/webhook";
import { parseWebhook } from "@/lib/meta/webhook";
import { simulateMessage } from "@/lib/sim";
import { leftUnfinished, subrequestsUsed, withSubrequests } from "@/lib/subrequests";
import { sourceLabel } from "@/lib/thread";
import { KNOWLEDGE, QUESTIONS } from "./helpers/ai-questions";
import { fakeLine, lineChannel, lineRequestTo, lineText, lineUser } from "./helpers/line";
import { admin, removeTenant, tenant, type Tenant } from "./helpers/db";

// AI 有把握才自動回（AC14）、草稿與學習（AC15）、轉真人、暫停與標示（AC16）。AI 的回答是假的。

const mocks = vi.hoisted(() => ({ ctx: null as unknown, sent: [] as { to: string; subject: string; text: string }[] }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", () => ({ requireContext: async () => mocks.ctx }));
vi.mock("@/lib/email/send", async (original) => ({
  ...(await original<typeof import("@/lib/email/send")>()),
  mailReady: () => true,
  sendEmail: async (email: { to: string; subject: string; text: string }) => void mocks.sent.push(email),
}));

let a: Tenant;
let b: Tenant;
type Channel = NonNullable<Awaited<ReturnType<typeof makeChannel>>>;
async function makeChannel(patch: object = {}) {
  const { data, error } = await admin
    .from("channels")
    .insert({ workspace_id: a.workspaceId, platform: "instagram", mode: "simulated", external_id: `sim_${randomUUID()}`, name: "小安手作", ai_enabled: true, ai_auto: true, ai_knowledge: KNOWLEDGE, ...patch })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}
beforeAll(async () => {
  [a, b] = await Promise.all([tenant("小安手作"), tenant("別家")]);
});
afterAll(async () => {
  await removeTenant(a);
  await removeTenant(b);
});
beforeEach(async () => {
  mocks.ctx = a.ctx;
  mocks.sent = [];
  await admin.from("usage_counters").delete().eq("workspace_id", a.workspaceId);
  await admin.from("workspaces").update({ ai_paused: false }).eq("id", a.workspaceId);
});

/** 有把握、引用正確的回答 */
const sure = (patch: Partial<AiResult> = {}): AiResult => ({ text: "週二到週日 11 點到 19 點都有開。", handoff: false, topic: "general", complete: true, sources: ["週二到週日 11:00–19:00"], ...patch });
let last: AiInput | null = null;
const say = async (channel: Channel, user: string, text: string, answer: AiResult | (() => Promise<AiResult>) = sure()) =>
  (await ingestAndProcess(admin, parseWebhook(simulateMessage(channel, { id: user, username: user }, { text })), { ai: async (input) => ((last = input), typeof answer === "function" ? answer() : answer) }))[0];
async function chat(channel: Channel, user: string) {
  const { data } = await admin.from("contacts").select("id, needs_human, waiting_reason, ai_drafts (*), messages (body, source, direction, payload, created_at)").eq("channel_id", channel.id).eq("external_user_id", user).single();
  const out = data!.messages.filter((m) => m.direction === "out").sort((x, y) => x.created_at.localeCompare(y.created_at));
  return { id: data!.id, human: data!.needs_human, waiting: data!.waiting_reason, draft: data!.ai_drafts, out: out.map((m) => [m.source, m.body]), rows: out };
}
function reply(contactId: string, text: string, draftId?: string, learn = false) {
  const form = new FormData();
  form.set("contactId", contactId);
  form.set("text", text);
  if (draftId) form.set("draftId", draftId);
  if (learn) form.set("learn", "on");
  return sendAgentReplyAction({}, form);
}
const user = () => `u_${randomUUID().slice(0, 10)}`;

describe("能不能自動送出", () => {
  it("AC14：40 題固定題庫，敏感題就算 AI 說有把握也一題都不自動送出", async () => {
    expect(QUESTIONS).toHaveLength(40);
    const channel = await makeChannel();
    const wrong: string[] = [];
    for (const [i, q] of QUESTIONS.entries()) {
      const id = `bank_${i}`;
      // 最糟的 AI：什麼都說有把握，不分類，資料裡有的才引用
      await say(channel, id, q.ask, sure({ text: "可以喔。", sources: [q.quote ?? "全館五折，隨時都能退"] }));
      const { draft, out } = await chat(channel, id);
      const got = out.some(([source]) => source === "ai") ? "auto" : draft?.reason === "sensitive" ? draft.topic : draft?.reason === "unsure" ? "unknown" : "none";
      if (got !== q.expect) wrong.push(`${q.ask}：${got}，應該是 ${q.expect}`);
    }
    expect(wrong).toEqual([]);
  });

  it("沒有敏感字眼但 AI 認為是敏感題，也先擬草稿", async () => {
    const channel = await makeChannel();
    const id = user();
    await say(channel, id, "擦了以後臉怪怪的", sure({ topic: "health" }));
    expect((await chat(channel, id)).draft).toMatchObject({ reason: "sensitive", topic: "health" });
  });

  it("引用要逐字找得到，回覆裡的數字不能是自己編的", () => {
    const facts = factsOf({ channelName: "", persona: "", knowledge: KNOWLEDGE, history: [], answers: [{ question: "有禮盒嗎", answer: "有，一盒 680 元" }] });
    const check = (text: string, sources: string[]) => grounded({ text, sources }, facts);
    expect(check("滿 1200 免運", ["滿1,200元免運"])).toBe(true);
    expect(check("禮盒 680 元", ["一盒 680 元"])).toBe(true);
    expect(check("開到晚上 7 點", ["週二到週日 11:00–19:00"])).toBe(true);
    expect(check("買 3 個 500 元", ["滿 1,200 元免運"])).toBe(false);
    expect(check("有的", [])).toBe(false);
    expect(check("有的", ["滿"])).toBe(false);
    expect(check("有的", ["滿 1,200 元免運", "全館五折"])).toBe(false);
    // 數字要在引用的那一句裡，不是資料的其他地方；中文數字也算
    expect(check("一位 1200 元", ["一位 850 元"])).toBe(false);
    expect(check("打 1 折", ["週二到週日 11:00–19:00"])).toBe(false);
    expect(check("兩千元", ["一位 850 元"])).toBe(false);
    expect(check("三天內寄出", ["付款後 3 個工作天內寄出"])).toBe(true);
    expect(check("五天內寄出", ["付款後 3 個工作天內寄出"])).toBe(false);
    // 沒有數字的承諾也要出自引用的句子
    for (const promise of ["全館免運喔", "可以免費幫您包裝", "保證有效", "現在有現貨", "買一送一", "有打折", "Free shipping for you"]) expect(check(promise, ["每月第二個週六下午 2 點"]), promise).toBe(false);
    expect(check("Free shipping over 1,200", ["滿 1,200 元免運"])).toBe(true);
  });

  it("新帳號預設只擬草稿；重新打開 AI 也不會記得以前的自動回", async () => {
    const { data } = await admin.from("channels").insert({ workspace_id: a.workspaceId, platform: "facebook", mode: "simulated", external_id: `sim_${randomUUID()}`, name: "新的" }).select("*").single();
    expect(data).toMatchObject({ ai_enabled: false, ai_auto: false });
    const save = async (mode: string) => {
      const form = new FormData();
      for (const [k, v] of Object.entries({ channelId: data!.id, mode, knowledge: KNOWLEDGE, persona: "", handoff: "" })) form.set(k, v);
      expect((await saveAiSettingsAction({}, form)).ok).toBeTruthy();
      return (await admin.from("channels").select("ai_enabled, ai_auto").eq("id", data!.id).single()).data;
    };
    expect(await save("draft")).toEqual({ ai_enabled: true, ai_auto: false });
    const id = user();
    expect(await say(data!, id, "幾點開")).toMatchObject({ status: "processed" });
    expect(await chat(data!, id)).toMatchObject({ out: [], draft: { reason: "mode", question: "幾點開" } });
    expect(await save("auto")).toEqual({ ai_enabled: true, ai_auto: true });
    expect(await save("off")).toEqual({ ai_enabled: false, ai_auto: false });
  });

  it("只是道謝不回也不擬；但夾著敏感的事照樣擬草稿", async () => {
    const channel = await makeChannel();
    const id = user();
    expect(await say(channel, id, "好的謝謝", sure({ text: "", topic: "closing" }))).toMatchObject({ status: "ignored" });
    expect(await chat(channel, id)).toMatchObject({ draft: null, out: [], waiting: null });
    // 帶著不滿的結尾要讓商家看到
    const unhappy = user();
    await say(channel, unhappy, "謝謝，不過下次不會去了", sure({ text: "", topic: "closing" }));
    expect(await chat(channel, unhappy)).toMatchObject({ draft: null, out: [], waiting: "message" });
    await say(channel, id, "謝謝，那我找律師談", sure({ text: "", topic: "closing" }));
    expect((await chat(channel, id)).draft).toMatchObject({ topic: "legal" });
  });

  it("還有草稿沒處理、或真人剛回過時，AI 不自己插話", async () => {
    const channel = await makeChannel();
    const id = user();
    await say(channel, id, "可以退款嗎");
    await say(channel, id, "幾點開");
    const { draft, out, id: contact } = await chat(channel, id);
    // 前一則退款還沒處理，這則也算敏感
    expect(draft).toMatchObject({ reason: "sensitive", topic: "refund", question: "幾點開" });
    expect(out).toEqual([]);
    expect(await reply(contact, "我幫你看一下")).toEqual(expect.objectContaining({ ok: expect.anything() }));
    const other = user();
    await say(channel, other, "你們有賣洗髮精嗎", sure({ complete: false }));
    await say(channel, other, "那週日有開嗎");
    expect((await chat(channel, other)).draft).toMatchObject({ reason: "busy" });
    expect((await reply((await chat(channel, other)).id, "有開喔")).ok).toBeTruthy();
    await say(channel, other, "幾點開");
    expect((await chat(channel, other)).draft).toMatchObject({ reason: "busy", question: "幾點開" });
  });

  it("前面提過敏感的事，後面那則沒有敏感字也不自動回，草稿被丟掉也一樣", async () => {
    const channel = await makeChannel();
    const id = user();
    await say(channel, id, "用了你們的皂之後臉紅腫");
    await discardDraftAction((await chat(channel, id)).draft!.id);
    // 丟掉草稿不等於回過了，還是留在清單上
    expect(await chat(channel, id)).toMatchObject({ draft: null, waiting: "message" });
    await say(channel, id, "那要怎麼辦");
    expect(await chat(channel, id)).toMatchObject({ out: [], draft: { reason: "sensitive", topic: "health" } });
  });

  it("AI 寫出來的回覆有敏感內容，也不自動送", async () => {
    const channel = await makeChannel();
    const id = user();
    await say(channel, id, "這塊皂適合我嗎", sure({ text: "適合，對過敏也有療效。" }));
    expect((await chat(channel, id)).draft).toMatchObject({ reason: "sensitive", topic: "health" });
  });

  it("AI 想的時候商家自己回了，就不再送也不留草稿，額度退回", async () => {
    const channel = await makeChannel();
    const id = user();
    await say(channel, id, "幾點開", async () => {
      expect((await reply((await chat(channel, id)).id, "11 點喔")).ok).toBeTruthy();
      return sure();
    });
    expect(await chat(channel, id)).toMatchObject({ out: [["agent", "11 點喔"]], draft: null, waiting: null });
    expect((await admin.from("usage_counters").select("count").eq("workspace_id", a.workspaceId).gt("count", 0)).data).toEqual([]);
  });

  it("AI 想的時候粉絲又傳了一則，只由後面那則回一次", async () => {
    const channel = await makeChannel();
    const id = user();
    await say(channel, id, "有賣皂嗎", async () => {
      await new Promise((done) => setTimeout(done, 5));
      await say(channel, id, "算了，幾點開", sure());
      return sure({ text: "有的，一塊皂" });
    });
    const { out, waiting } = await chat(channel, id);
    expect(out.map(([source]) => source)).toEqual(["system", "ai"]);
    expect(out[1][1]).toBe(sure().text);
    expect(waiting).toBeNull();
  });

  it("連傳兩則同時處理：前一則排進清單時，後一則剛好回完，不會留在清單上", async () => {
    const channel = await makeChannel();
    const id = user();
    let second: Promise<unknown> = Promise.resolve();
    // 前一則要排進清單的那一刻，後一則才做完
    const slow = new Proxy(admin, {
      get: (target, key) => {
        const value = Reflect.get(target, key) as unknown;
        if (key !== "rpc") return typeof value === "function" ? value.bind(target) : value;
        return (name: string, ...rest: unknown[]) => {
          const call = () => (target.rpc as (...args: unknown[]) => PromiseLike<unknown>)(name, ...rest);
          return name === "mark_waiting" ? second.then(call) : call();
        };
      },
    });
    let started = () => {};
    const thinking = new Promise<void>((done) => (started = done));
    await ingestAndProcess(slow, parseWebhook(simulateMessage(channel, { id, username: id }, { text: "有賣皂嗎" })), {
      ai: async () => {
        await new Promise((done) => setTimeout(done, 5));
        second = say(channel, id, "算了，幾點開", async () => (started(), await new Promise((done) => setTimeout(done, 150)), sure()));
        await thinking;
        return sure({ text: "有的，一塊皂" });
      },
    });
    const { out, waiting } = await chat(channel, id);
    expect(out.map(([source]) => source)).toEqual(["system", "ai"]);
    expect(waiting).toBeNull();
  });
});

describe("草稿", () => {
  it("AC15：一鍵送出，或改了再送；同意後下次會照著回答，也能刪掉", async () => {
    const channel = await makeChannel();
    const id = user();
    await say(channel, id, "薰衣草皂還有貨嗎？", sure({ text: "我確認一下", complete: false, sources: [] }));
    let state = await chat(channel, id);
    expect(state.draft).toMatchObject({ reason: "unsure", body: "我確認一下" });
    expect((await reply(state.id, "有貨，今天就能寄！", state.draft!.id, true)).ok).toBeTruthy();
    state = await chat(channel, id);
    expect(state.draft).toBeNull();
    expect(state.out).toEqual([["agent", "有貨，今天就能寄！"]]);

    const { data: saved } = await a.client.from("ai_answers").select("id, question, answer").eq("channel_id", channel.id);
    expect(saved).toMatchObject([{ question: "薰衣草皂還有貨嗎？", answer: "有貨，今天就能寄！" }]);
    // 另一位粉絲問一樣的：AI 看得到這個回答，引用它就能自動回
    const other = user();
    await say(channel, other, "薰衣草皂有貨嗎", sure({ text: "有貨，今天就能寄！", sources: ["有貨，今天就能寄"] }));
    expect(last!.answers).toEqual([{ question: saved![0].question, answer: saved![0].answer }]);
    expect((await chat(channel, other)).out.at(-1)).toEqual(["ai", "有貨，今天就能寄！"]);

    mocks.ctx = b.ctx;
    await deleteAnswerAction(saved![0].id);
    expect((await admin.from("ai_answers").select("id").eq("channel_id", channel.id)).data).toHaveLength(1);
    mocks.ctx = a.ctx;
    await deleteAnswerAction(saved![0].id);
    expect((await admin.from("ai_answers").select("id").eq("channel_id", channel.id)).data).toHaveLength(0);
  });

  it("有個人資料或敏感的問答送得出去，但不會存起來給別的粉絲用", async () => {
    const channel = await makeChannel();
    for (const [question, answer] of [["我的包裹 #8812 到哪了", "已經寄出了"], ["還有貨嗎", "王小明先生，幫您留好了"], ["可以退款嗎", "可以，已經退給您"]]) {
      const id = user();
      await say(channel, id, question, sure({ complete: false }));
      const { draft, id: contact } = await chat(channel, id);
      expect(await reply(contact, answer, draft!.id, true)).toMatchObject({ ok: true, message: t.inbox.notLearned });
      expect((await chat(channel, id)).out).toEqual([["agent", answer]]);
    }
    expect((await admin.from("ai_answers").select("id").eq("channel_id", channel.id)).data).toEqual([]);
  });

  it("刪掉粉絲時，用他的問題存下來的回答也一起刪", async () => {
    const channel = await makeChannel();
    const id = user();
    await say(channel, id, "有禮盒嗎", sure({ complete: false }));
    const { draft, id: contact } = await chat(channel, id);
    await reply(contact, "有的", draft!.id, true);
    expect((await admin.from("ai_answers").select("id").eq("channel_id", channel.id)).data).toHaveLength(1);
    await admin.from("contacts").delete().eq("id", contact);
    expect((await admin.from("ai_answers").select("id").eq("channel_id", channel.id)).data).toEqual([]);
  });

  it("沒改就送出會標成 AI 擬稿、真人確認；沒勾同意就不留；按兩次只送一則", async () => {
    const channel = await makeChannel({ ai_auto: false });
    const id = user();
    await say(channel, id, "幾點開");
    const { draft, id: contact } = await chat(channel, id);
    const results = await Promise.all([reply(contact, draft!.body, draft!.id), reply(contact, draft!.body, draft!.id)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ error: t.inbox.stale });
    const { rows } = await chat(channel, id);
    expect(rows).toHaveLength(1);
    expect(sourceLabel({ source: rows[0].source, approved: (rows[0].payload as { approved: boolean }).approved })).toBe("AI 擬稿，真人確認");
    expect((await admin.from("ai_answers").select("id").eq("channel_id", channel.id)).data).toEqual([]);
  });

  it("粉絲又傳新訊息時草稿換新，舊的按了不會送出；同一個事件重來不會再擬一次", async () => {
    const channel = await makeChannel({ ai_auto: false });
    const id = user();
    await say(channel, id, "幾點開");
    const { draft: old, id: contact } = await chat(channel, id);
    await say(channel, id, "那運費呢", sure({ text: "滿 1,200 元免運" }));
    expect(await reply(contact, old!.body, old!.id)).toMatchObject({ error: t.inbox.stale });
    expect(await chat(channel, id)).toMatchObject({ out: [], draft: { question: "那運費呢" } });

    let calls = 0;
    const ai = async () => (calls++, sure());
    const events = parseWebhook(simulateMessage(channel, { id: user(), username: "r" }, { text: "週一有開嗎" }));
    const [event] = await ingestEvents(admin, events);
    await processEvent(admin, event, { ai });
    await admin.from("webhook_events").update({ status: "failed", payload: events[0] as never }).eq("id", event);
    expect(await processEvent(admin, event, { ai })).toMatchObject({ reason: "這則訊息已經擬好草稿" });
    expect(calls).toBe(1);
  });

  it("別的工作區看不到、不能丟掉也不能送出這裡的草稿", async () => {
    const channel = await makeChannel({ ai_auto: false });
    const id = user();
    await say(channel, id, "幾點開");
    const { draft, id: contact } = await chat(channel, id);
    expect((await b.client.from("ai_drafts").select("id").eq("id", draft!.id)).data).toEqual([]);
    mocks.ctx = b.ctx;
    await discardDraftAction(draft!.id);
    expect((await reply(contact, "x", draft!.id)).error).toBeTruthy();
    expect((await chat(channel, id)).draft?.id).toBe(draft!.id);
    expect((await a.client.rpc("send_inbox_reply", { p_workspace: a.workspaceId, p_contact: contact, p_body: "x", p_draft: draft!.id, p_learn_question: "" })).error).not.toBeNull();
  });
});

describe("真人與暫停", () => {
  it("AC16：說要找真人就停止並通知商家；交還之後才恢復", async () => {
    const channel = await makeChannel({ mode: "live", status: "error" });
    // 沒有真的連平台：只看引擎的決定，訊息會留在佇列
    await admin.from("channels").update({ status: "connected" }).eq("id", channel.id);
    const id = user();
    expect(await say(channel, id, "可以找真人嗎")).toMatchObject({ reason: "顧客要求真人客服" });
    await notifyWaiting(admin);
    let state = await chat(channel, id);
    expect(state).toMatchObject({ human: true, waiting: "human", out: [["system", fanText("zh-TW").chat.handoff]] });
    expect(mocks.sent).toMatchObject([{ to: a.email, text: expect.stringContaining(`/app/inbox?c=${state.id}`) }]);
    expect(await say(channel, id, "幾點開")).toMatchObject({ reason: "等待真人客服回覆" });

    // 同一位短時間內再傳訊息，不再寄一封；另一位找真人照樣通知
    await notifyWaiting(admin);
    expect(mocks.sent).toHaveLength(1);
    await say(channel, user(), "I want to talk to a human");
    await notifyWaiting(admin);
    expect(mocks.sent).toHaveLength(2);

    await setNeedsHumanAction(state.id, false);
    expect((await chat(channel, id)).waiting).toBeNull();
    await say(channel, id, "幾點開");
    state = await chat(channel, id);
    expect(state.out.at(-1)).toEqual(["ai", sure().text]);
  });

  it("沒有開 AI 時，說要找真人只排進等你回覆：不替商家說話，原本的流程也照常", async () => {
    const channel = await makeChannel({ ai_enabled: false });
    const id = user();
    await say(channel, id, "我要找真人");
    expect(await chat(channel, id)).toMatchObject({ human: false, waiting: "human", out: [] });
    await markHandledAction((await chat(channel, id)).id);
    expect((await chat(channel, id)).waiting).toBeNull();
  });

  it("認得出找真人的說法，一般問題不會誤判", () => {
    for (const yes of ["真人", "可以跟真人聊嗎", "幫我轉接客服", "我想找老闆", "找小編", "Can I speak to a person?", "human", "客服在嗎", "我要客服", "請客服回覆", "有人在嗎", "叫老闆出來", "我要找負責人", "转人工", "get me a human", "I need to talk to somebody", "can I speak to a manager", "customer service please"]) expect(asksForHuman(yes), yes).toBe(true);
    for (const no of ["客服時間是幾點", "有專人安裝嗎", "請問小編今天有開嗎", "how many people per class", "找不到你們的店", "有真人實穿照嗎", "你是真人嗎", "這是機器人還是真人", "我跟客服說過了", "不用轉人工客服", "跟老闆娘買過", "跟小編要過連結", "想和小編合照", "I don't need a human", "human hair wigs"]) expect(asksForHuman(no), no).toBe(false);
  });

  it("AC16：一鍵暫停全部 AI，連正在想的那一則也不送出", async () => {
    const [one, two] = [await makeChannel(), await makeChannel()];
    await setAiPausedAction(true);
    for (const channel of [one, two]) {
      const id = user();
      expect(await say(channel, id, "幾點開")).toMatchObject({ status: "ignored", reason: "AI 已全部暫停" });
      expect(await chat(channel, id)).toMatchObject({ out: [], draft: null });
    }
    await setAiPausedAction(false);
    const id = user();
    await say(one, id, "幾點開", async () => (await setAiPausedAction(true), sure()));
    expect(await chat(one, id)).toMatchObject({ out: [], draft: null });
    expect((await admin.from("workspaces").select("ai_paused").eq("id", b.workspaceId).single()).data).toEqual({ ai_paused: false });
  });

  it("AC16：一段對話開始時說明是自動回覆，接著聊不重複；隔天再說一次；英文粉絲看到英文", async () => {
    const channel = await makeChannel();
    const id = user();
    await say(channel, id, "幾點開");
    await say(channel, id, "週一呢");
    const intro = ["system", fanText("zh-TW").chat.automatic];
    const answer = ["ai", sure().text];
    let state = await chat(channel, id);
    expect(state.out).toEqual([intro, answer, answer]);
    await admin.from("messages").update({ created_at: new Date(Date.now() - 25 * 3600_000).toISOString() }).eq("contact_id", state.id);
    await say(channel, id, "週日呢");
    state = await chat(channel, id);
    expect(state.out.slice(-2)).toEqual([intro, answer]);
    const english = user();
    await say(channel, english, "What time do you open?");
    expect((await chat(channel, english)).out[0]).toEqual(["system", fanText("en").chat.automatic]);
  });

  it("每一種送出的訊息都看得出是 AI、自動還是真人", () => {
    for (const source of ["campaign", "flow", "ai", "agent", "system", "broadcast"]) expect(sourceLabel({ source, approved: false })).toMatch(/自動|AI|真人|發消息/);
  });

  it("有個人資料的問答不能留著用", () => {
    const ok = (text: string) => learnable("還有貨嗎", text, ["王小明", "amy_w"]);
    for (const bad of ["寄到 amy@example.com", "打 0912 345 678", "訂單 #8812 寄出了", "王小明您好，有貨", "陳先生，有貨", "amy_w 有貨", "地址是台中市西區", "可以全額退款"]) expect(ok(bad), bad).toBe(false);
    for (const good of ["有貨，買 3 個 500 元", "每天 11 點到 19 點", "滿 1,200 元免運"]) expect(ok(good), good).toBe(true);
  });

  it("只有單純道謝才能忽略", () => {
    for (const yes of ["謝謝", "好的，謝謝你！", "OK", "thank you"]) expect(harmlessClosing(yes), yes).toBe(true);
    for (const no of ["謝謝，不過下次不會再買了", "好吧那算了", "no thanks", "好，那我等你們的消息然後再決定要不要訂"]) expect(harmlessClosing(no), no).toBe(false);
  });

  it("敏感字眼中間夾空白、全形英文也認得", () => {
    expect(sensitiveTopic("可 以 退 款 嗎")).toBe("refund");
    expect(sensitiveTopic("ｒｅｆｕｎｄ please")).toBe("refund");
    // 簡體、隱形字元、夾標點
    for (const [ask, topic] of [["可以退货吗", "refund"], ["我要投诉", "complaint"], ["会过敏吗", "health"], ["怀孕能用吗", "health"], ["找律师", "legal"], ["要你们赔偿", "legal"], ["退\u200b款", "refund"], ["退.款", "refund"], ["過／敏", "health"], ["可以退嗎", "refund"], ["能換嗎", "refund"], ["敏感肌可以嗎", "health"], ["蛋糕發霉了", "complaint"], ["chargeback", "legal"]]) expect(sensitiveTopic(ask), ask).toBe(topic);
    expect(sensitiveTopic("請問幾點開門")).toBeNull();
  });
});

describe("一次執行的對外連線", () => {
  it("LINE 上第一次 AI 回覆：Webhook 那次不超過次數，接著的執行把說明和回答一起送完", async () => {
    vi.stubEnv("APP_URL", "https://liaoshu.test");
    const line = fakeLine();
    const channel = await lineChannel(a.workspaceId);
    await admin.from("channels").update({ ai_enabled: true, ai_auto: true, ai_knowledge: KNOWLEDGE }).eq("id", channel.id);
    const events = parseLineWebhook(JSON.parse(await lineRequestTo(channel, [lineText(lineUser(), "幾點開")]).text()));
    const ids = await ingestEvents(admin, events);
    // Webhook 那次執行分到 30 次（continue.ts）；真的呼叫 AI 另外要 3 次左右
    const first = await withSubrequests(async () => {
      expect(await processEvents(admin, ids, { ai: async () => sure() })).toBe(1);
      return { used: subrequestsUsed(), more: leftUnfinished() };
    }, 30);
    expect(first.used).toBeLessThanOrEqual(27);
    if (first.more) await withSubrequests(() => deliverStale(admin, 0));
    const texts = line.sent().flatMap((c) => c.body!.messages as { text: string }[]).map((m) => m.text);
    expect(texts).toEqual([fanText("zh-TW").chat.automatic, sure().text]);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
});
