import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { audienceAction, sendBroadcastAction } from "@/app/actions/broadcasts";
import { t } from "@/i18n/app";
import { sendBroadcasts } from "@/lib/broadcast/send";
import { admin, join, newPage, removeTenant, tenant, type Tenant } from "./helpers/db";
import { fakeLine, lineChannel, lineError, lineUser, type LineAnswer } from "./helpers/line";

// 依標籤傳 LINE 消息：先看人數與額度，只送給符合條件的人，同一批不重複（AC11）。

const mocks = vi.hoisted(() => ({ later: null as null | (() => Promise<unknown>), ctx: null as unknown }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void (mocks.later = run) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", () => ({ requireContext: async () => mocks.ctx }));

type Channel = Awaited<ReturnType<typeof lineChannel>>;
const text = t.broadcasts;
const MULTICAST = "/v2/bot/message/multicast";

let a: Tenant;
let b: Tenant;
let channel: Channel;
let line: ReturnType<typeof fakeLine>;
beforeAll(async () => {
  [a, b] = await Promise.all([tenant(), tenant()]);
});
afterAll(async () => {
  await removeTenant(a);
  await removeTenant(b);
});
beforeEach(async () => {
  mocks.ctx = a.ctx;
  mocks.later = null;
  channel = await lineChannel(a.workspaceId);
  line = fakeLine();
});
afterEach(async () => {
  await admin.from("channels").delete().eq("workspace_id", a.workspaceId);
  await admin.from("broadcasts").delete().in("workspace_id", [a.workspaceId, b.workspaceId]);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** 一位加了好友的粉絲，回傳他的 LINE 編號 */
async function fan(tags: string[] = [], on = channel, workspaceId = a.workspaceId) {
  const user = lineUser();
  const { data } = await admin.from("contacts").insert({ workspace_id: workspaceId, channel_id: on.id, external_user_id: user }).select("id").single();
  await admin.rpc("line_fan", { p_contact: data!.id, p_friend: true, p_at: new Date().toISOString() });
  const { data: contact } = await admin.from("contacts").select("person_id").eq("id", data!.id).single();
  await admin.from("people").update({ tags }).eq("id", contact!.person_id!);
  return { user, contactId: data!.id, personId: contact!.person_id! };
}
const draft = (patch: { tag?: string; body?: string; button?: { title: string; url: string } | null; channelId?: string; expected?: number } = {}) => ({ kind: "line" as const, id: crypto.randomUUID(), channelId: channel.id, tag: "", body: "新課程開放報名", button: null, expected: 1, ...patch });
const flush = () => mocks.later!();
const sentTo = () => line.sent().filter((c) => c.path === MULTICAST).map((c) => (c.body!.to as string[]).toSorted());
const load = async (id: string) => (await admin.from("broadcasts").select("status, total, sent, failed, error").eq("id", id).single()).data;
const answer = (reply: LineAnswer) => (line = fakeLine((call) => (call.path === MULTICAST ? reply(call) : undefined)));

describe("傳 LINE 消息", () => {
  it("先看人數與剩餘額度；只送給有標籤、沒封鎖、同一個官方帳號的粉絲，收件匣也看得到", async () => {
    const [yes, , blocked] = [await fan(["咖啡", "VIP"]), await fan(["茶"]), await fan(["咖啡"])];
    await admin.rpc("line_fan", { p_contact: blocked.contactId, p_friend: false, p_at: new Date().toISOString() });
    const other = await lineChannel(a.workspaceId);
    await fan(["咖啡"], other);
    const page = await newPage(a.workspaceId);
    const emailOnly = await join(page);
    await admin.from("people").update({ tags: ["咖啡"] }).eq("id", emailOnly);

    expect(await audienceAction({ channelId: channel.id, tag: "咖啡" })).toEqual({ count: 1, quota: { limit: 200, used: 150 } });
    expect(await audienceAction({ channelId: channel.id, tag: "" })).toMatchObject({ count: 2 });
    const input = draft({ tag: "咖啡", button: { title: "看活動", url: "https://liaoshu.test/p/abc" } });
    expect(await sendBroadcastAction(input)).toEqual({ ok: true });
    await flush();
    expect(sentTo()).toEqual([[yes.user]]);
    expect(JSON.stringify(line.sent()[0].body)).toContain("https://liaoshu.test/p/abc");
    expect(await load(input.id)).toEqual({ status: "done", total: 1, sent: 1, failed: 0, error: null });
    const { data: message } = await admin.from("messages").select("body, source, status, payload").eq("contact_id", yes.contactId).single();
    expect(message).toMatchObject({ body: "新課程開放報名", source: "broadcast", status: "sent", payload: { buttons: [{ type: "url", title: "看活動" }] } });
  });

  it("同一次送出按兩下、排程同時跑，每個人都只收到一次", async () => {
    await fan();
    const input = draft();
    const results = await Promise.all([sendBroadcastAction(input), sendBroadcastAction(input)]);
    expect(results).toEqual([{ ok: true }, { ok: true }]);
    await Promise.all([sendBroadcasts(admin), sendBroadcasts(admin), sendBroadcasts(admin)]);
    expect(sentTo()).toHaveLength(1);
    expect(await load(input.id)).toMatchObject({ total: 1, sent: 1 });
  });

  it("很多程序同時認領，同一批只有一個拿得到", async () => {
    await fan();
    for (let round = 0; round < 25; round += 1) {
      const id = crypto.randomUUID();
      await admin.rpc("create_broadcast", { p_id: id, p_workspace: a.workspaceId, p_user: a.userId, p_kind: "line", p_channel: channel.id, p_tag: null, p_subject: null, p_body: "嗨", p_button: null, p_expected: 99, p_batch: 500 } as never);
      const claims = await Promise.all(Array.from({ length: 10 }, () => admin.rpc("claim_broadcast_batch", { p_kind: "line" })));
      expect(claims.flatMap((c) => c.data!.map((row) => row.broadcast_id))).toEqual([id]);
    }
  });

  it("連線中斷時用同一個代碼重送；LINE 說已經收過就算送到", async () => {
    await fan();
    let calls = 0;
    answer(() => (calls++ === 0 ? "offline" : lineError(409, "The retry key is already accepted")));
    const input = draft();
    await sendBroadcastAction(input);
    await flush();
    expect(await load(input.id)).toMatchObject({ status: "sending", sent: 0 });
    await sendBroadcasts(admin);
    expect(calls).toBe(1); // 剛失敗的先等兩分鐘
    await admin.from("broadcast_recipients").update({ sending_at: new Date(Date.now() - 3 * 60_000).toISOString() }).eq("broadcast_id", input.id);
    await sendBroadcasts(admin);
    const keys = line.sent().map((c) => c.retryKey);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(keys).size).toBe(1);
    expect(await load(input.id)).toMatchObject({ status: "done", sent: 1, error: null });
  });

  it("超過 500 人分批送，每一批的代碼不同；確認後才封鎖的人會跳過", async () => {
    const [first, second] = [await fan(), await fan()];
    const id = crypto.randomUUID();
    const make = (rest = {}) =>
      admin.rpc("create_broadcast", { p_id: id, p_workspace: a.workspaceId, p_user: a.userId, p_kind: "line", p_channel: channel.id, p_tag: null, p_subject: null, p_body: "嗨", p_button: null, p_expected: 3, p_batch: 1, ...rest } as never).single();
    const third = await fan();
    expect((await make()).data).toEqual({ result: "created", total: 3 });
    await admin.rpc("line_fan", { p_contact: second.contactId, p_friend: false, p_at: new Date().toISOString() });
    await sendBroadcasts(admin);
    expect(sentTo().flat().toSorted()).toEqual([first.user, third.user].toSorted());
    expect(new Set(line.sent().map((c) => c.retryKey)).size).toBe(2);
    expect(await load(id)).toMatchObject({ status: "done", total: 3, sent: 2, failed: 0 });
  });

  it("額度不夠先擋下來；送的時候才用完，剩下的批次也停止並寫明原因", async () => {
    await Promise.all(Array.from({ length: 3 }, () => fan()));
    line = fakeLine((call) => (call.path.endsWith("/consumption") ? { json: { totalUsage: 198 } } : undefined));
    expect(await sendBroadcastAction(draft({ expected: 3 }))).toEqual({ error: text.quotaShort(2), recount: true });
    expect(mocks.later).toBeNull();
    answer(() => lineError(429, "You have reached your monthly limit."));
    const input = draft({ expected: 3 });
    await sendBroadcastAction(input);
    await flush();
    expect(await load(input.id)).toMatchObject({ status: "failed", sent: 0, failed: 3, error: expect.stringContaining("額度用完") });
  });

  it("人數比確認時多，要重新確認；沒有符合的人不會送", async () => {
    await Promise.all([fan(), fan()]);
    expect(await sendBroadcastAction(draft({ expected: 1 }))).toEqual({ error: text.errors.changed(2), recount: true });
    expect(await sendBroadcastAction(draft({ tag: "沒有人" }))).toEqual({ error: text.errors.empty, recount: true });
    expect(await sendBroadcastAction(draft({ body: "  " }))).toEqual({ error: text.errors.text });
    expect(await sendBroadcastAction(draft({ button: { title: "看", url: "javascript:alert(1)" } }))).toEqual({ error: text.errors.button });
    expect(line.sent()).toEqual([]);
  });

  it("別的工作區的官方帳號、粉絲和紀錄都碰不到", async () => {
    const theirs = await lineChannel(b.workspaceId);
    await fan(["咖啡"], theirs, b.workspaceId);
    expect(await audienceAction({ channelId: theirs.id, tag: "" })).toEqual({ error: text.errors.channel });
    expect(await sendBroadcastAction(draft({ channelId: theirs.id }))).toEqual({ error: text.errors.channel });
    const direct = await a.client.rpc("broadcast_audience", { p_workspace: b.workspaceId, p_kind: "line", p_channel: theirs.id, p_tag: null as never });
    expect(direct.data).toEqual([]);
    await fan();
    const input = draft();
    await sendBroadcastAction(input);
    expect((await b.client.from("broadcasts").select("id")).data).toEqual([]);
    expect((await a.client.from("broadcasts").select("id")).data).toEqual([{ id: input.id }]);
  });

  it("LINE 不接受其中一批，其他批照樣送", async () => {
    await Promise.all([fan(), fan()]);
    let calls = 0;
    answer(() => (calls++ === 0 ? lineError(400, "The property, 'to', in the request body is invalid") : { json: {} }));
    const id = crypto.randomUUID();
    await admin.rpc("create_broadcast", { p_id: id, p_workspace: a.workspaceId, p_user: a.userId, p_kind: "line", p_channel: channel.id, p_tag: null, p_subject: null, p_body: "嗨", p_button: null, p_expected: 2, p_batch: 1 } as never);
    await sendBroadcasts(admin);
    expect(await load(id)).toMatchObject({ status: "done", sent: 1, failed: 1, error: expect.any(String) });
  });

  it("一份消息處理時出錯，不會拖住後面的", async () => {
    await fan();
    await join(await newPage(a.workspaceId));
    const broken = crypto.randomUUID();
    await admin.rpc("create_broadcast", { p_id: broken, p_workspace: a.workspaceId, p_user: a.userId, p_kind: "email", p_channel: null, p_tag: null, p_subject: "x", p_body: "x", p_button: null, p_expected: 99, p_batch: 100 } as never);
    vi.stubEnv("APP_URL", "");
    vi.stubEnv("NODE_ENV", "production");
    const input = draft();
    await sendBroadcastAction(input);
    expect(await sendBroadcasts(admin, ["email", "line"])).toBe(1);
    expect(await load(input.id)).toMatchObject({ status: "done", sent: 1 });
    expect(await load(broken)).toMatchObject({ status: "sending", error: expect.stringContaining("稍後會再試") });
  });

  it("送出途中移除官方帳號，不會一直卡在正在送出", async () => {
    await fan();
    const input = draft();
    await sendBroadcastAction(input);
    await admin.from("channels").delete().eq("id", channel.id);
    await sendBroadcasts(admin);
    expect(await load(input.id)).toMatchObject({ status: "stopped", sent: 0, error: expect.stringContaining("已經移除") });
    expect(line.sent()).toEqual([]);
  });
});
