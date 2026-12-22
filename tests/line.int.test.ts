import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { removeChannelAction } from "@/app/actions/channels";
import { sendAgentReplyAction } from "@/app/actions/contacts";
import { POST } from "@/app/api/webhooks/line/route";
import { t } from "@/i18n/app";
import { deliverQueued } from "@/lib/engine/deliver";
import { encodePayload } from "@/lib/flow/types";
import { checkLine, connectLine, credentialProblem } from "@/lib/line/connect";
import { lineCredentials } from "@/lib/line/credentials";
import { renderLine } from "@/lib/line/render";
import { weekStartIso } from "@/lib/plans";
import { admin, join, newPage, removeTenant, tenant, type Tenant } from "./helpers/db";
import { fakeLine, lineChannel, lineError, lineFollow, lineRequestTo, lineText, lineUser, newCredentials, type LineAnswer } from "./helpers/line";

// LINE 官方帳號。回應格式照官方文件寫，真實帳號還沒驗證過。

const mocks = vi.hoisted(() => ({ later: null as null | (() => Promise<unknown>), ctx: null as unknown }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void (mocks.later = run) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", () => ({ requireContext: async () => mocks.ctx }));

let a: Tenant;
let b: Tenant;
beforeAll(async () => {
  [a, b] = await Promise.all([tenant(), tenant()]);
  mocks.ctx = a.ctx;
});
afterAll(async () => {
  await removeTenant(a);
  await removeTenant(b);
});
beforeEach(() => {
  vi.stubEnv("APP_URL", "https://liaoshu.test");
  // 一次處理完一批事件；分段執行在 background.int.test.ts 測
  vi.stubEnv("SUBREQUEST_LIMIT", "500");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Channel = Awaited<ReturnType<typeof lineChannel>>;
/** LINE 送來一批事件，處理完才回來 */
async function receive(channel: Channel, events: Parameters<typeof lineRequestTo>[1], secret?: string) {
  mocks.later = null;
  const res = await POST(lineRequestTo(channel, events, secret));
  await (mocks.later as null | (() => Promise<unknown>))?.();
  return res.status;
}
const contactOf = async (channel: Channel, userId: string) =>
  (await admin.from("contacts").select("*, people (display_name, first_reachable_at, contact_points (kind, opted_out_at))").eq("channel_id", channel.id).eq("external_user_id", userId).maybeSingle()).data;
const thread = async (contactId: string) => (await admin.from("messages").select("*").eq("contact_id", contactId).order("created_at")).data!;
const summary = async (x: Tenant) => (await x.client.rpc("fan_summary", { p_workspace: x.workspaceId, p_since: weekStartIso() })).data as { total: number; sources: { source: string | null }[] };
const reachable = async (x: Tenant) => (await summary(x)).total;

/** 收到「菜單」就連續回三則，最後一則有按鈕 */
async function menuRule(channel: Channel) {
  const message = (id: string, text: string, next: string | null, more = {}) => ({ id, type: "message", text, buttons: [], quickReplies: [], next, ...more });
  const { data: flow } = await admin
    .from("flows")
    .insert({
      workspace_id: channel.workspace_id,
      name: "菜單",
      definition: { start: "m1", nodes: [message("m1", "你好", "m2"), message("m2", "這是菜單", "m3"), message("m3", "要訂位嗎？", null, { buttons: [{ type: "postback", title: "我要訂位", next: "m4" }] }), message("m4", "幾位呢？", null)] },
    })
    .select("id")
    .single();
  await admin.from("dm_rules").insert({ workspace_id: channel.workspace_id, channel_id: channel.id, name: "菜單", match_mode: "contains_any", keywords: ["菜單"], flow_id: flow!.id, status: "active" });
  return flow!.id;
}

describe("接收訊息", () => {
  it("粉絲傳訊會進收件匣並登記成粉絲；重送的不會重複", async () => {
    const channel = await lineChannel(a.workspaceId);
    fakeLine();
    const user = lineUser();
    const before = await reachable(a);
    const text = lineText(user, "你們幾點開門");
    expect(await receive(channel, [text, lineText(user, "", { message: { id: `s-${user}`, type: "sticker" } })])).toBe(200);
    expect(await receive(channel, [text])).toBe(200);
    const contact = (await contactOf(channel, user))!;
    expect(contact).toMatchObject({ display_name: "小美", people: { display_name: "小美", contact_points: [{ kind: "line", opted_out_at: null }] } });
    expect((await thread(contact.id)).map((m) => m.body)).toEqual(["你們幾點開門", "［貼圖］"]);
    expect(await reachable(a)).toBe(before + 1);
    expect((await summary(a)).sources.map((s) => s.source)).toContain("line");
    // 後台連線看得到自己的，看不到別人的
    expect((await a.client.from("contacts").select("id").eq("id", contact.id)).data).toHaveLength(1);
    expect((await b.client.from("contacts").select("id").eq("id", contact.id)).data).toHaveLength(0);
  });

  it("簽章不對、不認得的帳號、拿別人的密鑰簽，都不收；空的驗證要求回 200", async () => {
    const [mine, theirs] = [await lineChannel(a.workspaceId), await lineChannel(b.workspaceId)];
    fakeLine();
    const user = lineUser();
    expect(await receive(mine, [lineText(user, "嗨")], theirs.secret)).toBe(401);
    expect(await receive({ ...mine, external_id: lineUser() }, [lineText(user, "嗨")])).toBe(401);
    const unsigned = new Request("https://liaoshu.test/api/webhooks/line", { method: "POST", body: JSON.stringify({ destination: mine.external_id, events: [] }) });
    expect((await POST(unsigned)).status).toBe(401);
    expect(await contactOf(mine, user)).toBeNull();
    expect(await receive(mine, [])).toBe(200);
  });

  it("有人用自己的帳號造出一樣的訊息編號，不會讓別人的訊息被當成重送", async () => {
    const [mine, theirs] = [await lineChannel(a.workspaceId), await lineChannel(b.workspaceId)];
    fakeLine();
    const user = lineUser();
    const text = lineText(user, "嗨");
    await receive(theirs, [text]);
    await receive(mine, [text]);
    expect(await thread((await contactOf(mine, user))!.id)).toHaveLength(1);
  });

  it("群組與待命模式的事件不處理", async () => {
    const channel = await lineChannel(a.workspaceId);
    fakeLine();
    const user = lineUser();
    await receive(channel, [lineText(user, "嗨", { source: { type: "group", groupId: "C1", userId: user } }), lineText(user, "嗨", { mode: "standby" })]);
    expect(await contactOf(channel, user)).toBeNull();
  });
});

describe("回覆", () => {
  it("連續幾則用回覆一次送出，不佔訊息額度；點按鈕接續流程", async () => {
    const channel = await lineChannel(a.workspaceId);
    const flowId = await menuRule(channel);
    const line = fakeLine();
    const user = lineUser();
    const asked = lineText(user, "菜單");
    await receive(channel, [asked]);
    expect(line.sent().map((c) => [c.path, (c.body!.messages as unknown[]).length, c.body!.replyToken])).toEqual([["/v2/bot/message/reply", 3, asked.replyToken]]);
    const contact = (await contactOf(channel, user))!;
    expect((await thread(contact.id)).map((m) => [m.direction, m.status])).toEqual([["in", "received"], ["out", "sent"], ["out", "sent"], ["out", "sent"]]);

    const [last] = (line.sent()[0].body!.messages as Record<string, never>[]).slice(-1) as unknown as [{ contents: { footer: { contents: { action: { data: string } }[] } } }];
    const { data } = last.contents.footer.contents[0].action;
    expect(data).toBe(`${encodePayload(flowId, "m4")}\n我要訂位`);
    await receive(channel, [lineText(user, "", { type: "postback", postback: { data } })]);
    expect((await thread(contact.id)).slice(-2).map((m) => m.body)).toEqual(["我要訂位", "幾位呢？"]);
  });

  it("回覆代碼不能用時改用主動傳送；連線中斷會用同一個代碼重送，LINE 說收過了就算送到", async () => {
    const channel = await lineChannel(a.workspaceId);
    await menuRule(channel);
    let push: ReturnType<LineAnswer> = "offline";
    const line = fakeLine((call) => (call.path.endsWith("/reply") ? lineError(400, "Invalid reply token") : call.path.endsWith("/push") ? push : undefined));
    const user = lineUser();
    await receive(channel, [lineText(user, "菜單")]);
    const contact = (await contactOf(channel, user))!;
    expect((await thread(contact.id)).slice(1).map((m) => m.status)).toEqual(["queued", "queued", "queued"]);
    // 一分鐘後代碼過期，直接主動傳送
    await admin.from("messages").update({ payload: { reply_to: "x", reply: { token: "old", at: Date.now() - 60_000 } } }).eq("contact_id", contact.id).eq("status", "queued");
    push = lineError(409, "The retry key is already accepted");
    await deliverQueued(admin, contact.id);
    expect((await thread(contact.id)).slice(1).map((m) => m.status)).toEqual(["sent", "sent", "sent"]);
    const pushes = line.sent().filter((c) => c.path.endsWith("/push"));
    expect(line.sent().filter((c) => c.path.endsWith("/reply"))).toHaveLength(1);
    expect(pushes.map((c) => (c.body!.messages as unknown[]).length)).toEqual([3, 3]);
    expect(pushes[0].retryKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(pushes[1].retryKey).toBe(pushes[0].retryKey);
  });

  it("用回覆送出時連線中斷，不確定有沒有送到就不重送", async () => {
    const channel = await lineChannel(a.workspaceId);
    await menuRule(channel);
    const line = fakeLine((call) => (call.path.endsWith("/reply") ? "offline" : undefined));
    const user = lineUser();
    await receive(channel, [lineText(user, "菜單")]);
    expect(line.sent()).toHaveLength(1);
    expect((await thread((await contactOf(channel, user))!.id)).slice(1).map((m) => [m.status, m.unsure])).toEqual(Array(3).fill(["failed", true]));
  });

  it("商家從收件匣回覆：沒有 24 小時限制；額度用完會說明，不會一直重試", async () => {
    const channel = await lineChannel(a.workspaceId);
    let answer: ReturnType<LineAnswer> = undefined;
    const line = fakeLine((call) => (call.path.endsWith("/push") ? answer : undefined));
    const user = lineUser();
    await receive(channel, [lineText(user, "嗨")]);
    const contact = (await contactOf(channel, user))!;
    await admin.from("contacts").update({ last_inbound_at: new Date(Date.now() - 5 * 86_400_000).toISOString() }).eq("id", contact.id);
    const reply = (text: string) => {
      const form = new FormData();
      form.set("contactId", contact.id);
      form.set("text", text);
      return sendAgentReplyAction({}, form);
    };
    expect(await reply("早上十點")).toMatchObject({ ok: true });
    expect(line.sent().at(-1)).toMatchObject({ path: "/v2/bot/message/push", body: { to: user, messages: [{ type: "text", text: "早上十點" }] } });
    answer = lineError(429, "You have reached your monthly limit.");
    expect((await reply("再說一次")).ok).toBeFalsy();
    expect((await thread(contact.id)).at(-1)).toMatchObject({ status: "failed", unsure: false, error: expect.stringContaining("訊息額度用完了") });
  });

  it("換過密鑰就標成要重新連結", async () => {
    const channel = await lineChannel(a.workspaceId);
    fakeLine((call) => (call.path === "/oauth2/v3/token" ? { status: 400, json: { error: "invalid_client", error_description: "invalid client_secret" } } : undefined));
    await receive(channel, [lineText(lineUser(), "嗨")]);
    const { data: contact } = await admin.from("contacts").select("id").eq("channel_id", channel.id).single();
    await admin.from("messages").insert({ workspace_id: a.workspaceId, channel_id: channel.id, contact_id: contact!.id, direction: "out", kind: "dm", body: "嗨", source: "agent", status: "queued" });
    await deliverQueued(admin, contact!.id);
    expect((await admin.from("channels").select("status").eq("id", channel.id).single()).data!.status).toBe("error");
  });
});

describe("好友狀態", () => {
  it("加好友就算可聯絡，封鎖就不算；晚到的舊事件不會蓋掉新的", async () => {
    const channel = await lineChannel(a.workspaceId);
    const line = fakeLine();
    const user = lineUser();
    const before = await reachable(a);
    const now = Date.now();
    await receive(channel, [lineFollow(user, true, { timestamp: now - 5000 })]);
    expect(await reachable(a)).toBe(before + 1);
    await receive(channel, [lineFollow(user, false, { timestamp: now })]);
    expect(await reachable(a)).toBe(before);
    await receive(channel, [lineFollow(user, true, { timestamp: now - 3000 })]);
    expect(await reachable(a)).toBe(before);

    const contact = (await contactOf(channel, user))!;
    const form = new FormData();
    form.set("contactId", contact.id);
    form.set("text", "嗨");
    expect((await sendAgentReplyAction({}, form)).error).toBe(t.line.fanBlocked);
    await admin.from("messages").insert({ workspace_id: a.workspaceId, channel_id: channel.id, contact_id: contact.id, direction: "out", kind: "dm", body: "嗨", source: "agent", status: "queued" });
    await deliverQueued(admin, contact.id);
    expect(line.sent()).toEqual([]);
    expect((await thread(contact.id)).at(-1)).toMatchObject({ status: "failed", error: expect.stringContaining("封鎖") });

    await receive(channel, [lineFollow(user, true, { timestamp: now + 1000 })]);
    expect(await reachable(a)).toBe(before + 1);
  });

  it("沒互動過就封鎖的人不進名單；粉絲自己退出後，只是再傳訊不會變回可聯絡", async () => {
    const channel = await lineChannel(a.workspaceId);
    fakeLine();
    const [stranger, quitter] = [lineUser(), lineUser()];
    await receive(channel, [lineFollow(stranger, false), lineText(quitter, "嗨")]);
    expect((await contactOf(channel, stranger))!.person_id).toBeNull();
    const { person_id } = (await contactOf(channel, quitter))!;
    await admin.from("contact_points").update({ opted_out_at: new Date().toISOString() }).eq("person_id", person_id!);
    await receive(channel, [lineText(quitter, "再問一下")]);
    expect((await contactOf(channel, quitter))!.people!.contact_points[0].opted_out_at).not.toBeNull();
  });

  it("移除官方帳號：只有 LINE 的粉絲一起移除，另外留過 Email 的留著", async () => {
    const channel = await lineChannel(a.workspaceId);
    fakeLine();
    const [only, both] = [lineUser(), lineUser()];
    await receive(channel, [lineFollow(only), lineFollow(both)]);
    const [x, y] = [(await contactOf(channel, only))!, (await contactOf(channel, both))!];
    const person = await join(await newPage(a.workspaceId));
    await admin.from("contact_points").update({ person_id: person }).eq("person_id", y.person_id!);
    await admin.from("contacts").update({ person_id: person }).eq("id", y.id);
    expect(await removeChannelAction(channel.id)).toMatchObject({ ok: true });
    const { data: left } = await admin.from("people").select("id, contact_points (kind)").in("id", [x.person_id!, person]);
    expect(left).toEqual([{ id: person, contact_points: [{ kind: "email" }] }]);
  });
});

describe("連結官方帳號", () => {
  const connect = (x: Tenant, credentials = newCredentials(), channels: number | null = null) => connectLine(admin, { id: x.workspaceId, channels }, credentials);
  const statusOf = async (id: string) => (await admin.from("channels").select("status, status_detail").eq("id", id).single()).data;

  it("全部設定好：設定接收網址、確認打開、實際送一次，才算連好；密鑰加密保存", async () => {
    const bot = { userId: lineUser(), displayName: "小安咖啡" };
    const line = fakeLine(undefined, bot);
    const credentials = newCredentials();
    const result = await connect(a, credentials);
    if (!result.ok) throw new Error(result.problem);
    expect(result.setup).toMatchObject({ name: "小安咖啡", otherTool: null, checks: [{ step: "endpoint", problem: null }, { step: "enabled", problem: null }, { step: "delivery", problem: null }] });
    expect(line.state.endpoint).toBe("https://liaoshu.test/api/webhooks/line");
    expect(await statusOf(result.setup.id)).toEqual({ status: "connected", status_detail: null });
    const { data: secret } = await admin.from("channel_secrets").select("*").eq("channel_id", result.setup.id).single();
    expect(JSON.stringify(secret)).not.toContain(credentials.secret);
    expect(lineCredentials(secret!)).toEqual(credentials);
    expect((await a.client.from("channel_secrets").select("channel_id")).data ?? []).toEqual([]);

    // 同一個帳號：自己再連一次是更新，別的工作區不能搶走
    expect(await connect(a, credentials, 1)).toMatchObject({ ok: true, setup: { id: result.setup.id } });
    expect(await connect(b, credentials)).toEqual({ ok: false, problem: t.line.problems.taken });
    expect(await checkLine(admin, b.workspaceId, result.setup.id)).toEqual({ ok: false, problem: t.line.problems.notFound });
  });

  it("填錯時直接說是哪一格", () => {
    const { channelId, secret } = newCredentials();
    const p = t.line.problems;
    expect(credentialProblem({ channelId, secret })).toBeNull();
    expect(credentialProblem({ channelId: secret, secret: channelId })).toBe(p.swapped);
    expect(credentialProblem({ channelId: "@123abcde", secret })).toBe(p.notChannelId);
    expect(credentialProblem({ channelId: lineUser(), secret })).toBe(p.notChannelId);
    expect(credentialProblem({ channelId: "12345", secret })).toBe(p.badId);
    expect(credentialProblem({ channelId, secret: secret.slice(1) })).toBe(p.badSecret);
    expect(credentialProblem({ channelId, secret: "a".repeat(170) })).toBe(p.accessToken);
  });

  it.each<[string, LineAnswer, string]>([
    ["兩組代碼對不起來", (c) => (c.path === "/oauth2/v3/token" ? { status: 400, json: { error: "invalid_client" } } : undefined), t.line.problems.refused],
    ["LINE Login 的代碼", (c) => (c.path === "/v2/bot/info" ? lineError(403, "Access to this API is not available for your account") : undefined), t.line.problems.notMessaging],
    ["LINE 沒有回應", (c) => (c.path === "/v2/bot/info" ? "offline" : undefined), t.line.problems.busy],
  ])("%s：說明原因，不留下帳號", async (_, answer, problem) => {
    const bot = { userId: lineUser() };
    fakeLine(answer, bot);
    expect(await connect(a)).toEqual({ ok: false, problem });
    expect((await admin.from("channels").select("id").eq("external_id", bot.userId)).data).toEqual([]);
  });

  it("Webhook 沒打開、試送失敗：指出是哪一步，修好後再檢查就通過", async () => {
    let broken = true;
    const line = fakeLine((c) => (broken && c.path.endsWith("/webhook/test") ? { json: { success: false, reason: "COULD_NOT_CONNECT", statusCode: 0 } } : undefined));
    line.state.active = false;
    const result = await connect(a);
    if (!result.ok) throw new Error(result.problem);
    expect(result.setup.checks.map((c) => Boolean(c.problem))).toEqual([false, true, true]);
    expect(await statusOf(result.setup.id)).toEqual({ status: "error", status_detail: t.line.problems.disabled });
    line.state.active = true;
    broken = false;
    expect(await checkLine(admin, a.workspaceId, result.setup.id)).toMatchObject({ ok: true });
    expect(await statusOf(result.setup.id)).toEqual({ status: "connected", status_detail: null });
  });

  it("原本接著別的工具：先問過才改接", async () => {
    const line = fakeLine();
    line.state.endpoint = "https://bot.other.example/hook";
    const result = await connect(a);
    if (!result.ok) throw new Error(result.problem);
    expect(result.setup.otherTool).toBe("bot.other.example");
    expect(line.state.endpoint).toBe("https://bot.other.example/hook");
    expect((await statusOf(result.setup.id))!.status).toBe("error");
    expect(await checkLine(admin, a.workspaceId, result.setup.id, true)).toMatchObject({ ok: true, setup: { otherTool: null } });
    expect(line.state.endpoint).toBe("https://liaoshu.test/api/webhooks/line");
  });

  it("超過方案數量不連結", async () => {
    fakeLine();
    expect(await connect(a, newCredentials(), 1)).toEqual({ ok: false, problem: t.line.problems.limit(1) });
  });
});

it("訊息格式：有按鈕用 Flex，快速回覆附在後面，字數不超過 LINE 的上限", () => {
  const flow = "00000000-0000-0000-0000-000000000000";
  const message = renderLine({ text: "長".repeat(3000), buttons: [{ type: "url", title: "打開", url: "https://example.com/中文" }], quickReplies: [{ title: "好", payload: encodePayload(flow, "x") }] }) as {
    altText: string;
    contents: { body: { contents: { text: string }[] }; footer: { contents: { action: { uri: string } }[] } };
    quickReply: { items: { action: { displayText: string } }[] };
  };
  expect(message.altText.length).toBeLessThanOrEqual(400);
  expect(message.contents.body.contents[0].text.length).toBeLessThanOrEqual(2000);
  expect(message.contents.footer.contents[0].action.uri).toBe("https://example.com/%E4%B8%AD%E6%96%87");
  expect(message.quickReply.items[0].action.displayText).toBe("好");
});
