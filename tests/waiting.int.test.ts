import { createECDH, randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { markHandledAction, setNeedsHumanAction } from "@/app/actions/contacts";
import { removePushAction, savePushAction, testPushAction } from "@/app/actions/push";
import { t } from "@/i18n/app";
import { hashToken, newToken, signOut } from "@/lib/accounts";
import { ingestAndProcess } from "@/lib/engine/process";
import { parseWebhook } from "@/lib/meta/webhook";
import { notifyWaiting } from "@/lib/notify";
import { purgeExpiredRecords } from "@/lib/retention";
import { simulateMessage } from "@/lib/sim";
import { admin, removeTenant, sql, tenant, type Tenant } from "./helpers/db";

// 等你回覆的清單與手機通知（AC18 的本機部分）。推播服務是假的。

const mocks = vi.hoisted(() => ({ ctx: null as unknown, session: "", mail: [] as { to: string; subject: string }[], mailFails: false }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", () => ({ requireContext: async () => mocks.ctx }));
vi.mock("@/lib/session-cookie", async (original) => ({ ...(await original<object>()), sessionCookie: { read: async () => mocks.session } }));
vi.mock("@/lib/email/send", async (original) => ({
  ...(await original<object>()),
  mailReady: () => true,
  sendEmail: async (email: { to: string; subject: string }) => {
    if (mocks.mailFails) throw new Error("壞了");
    mocks.mail.push(email);
  },
}));

let a: Tenant;
let b: Tenant;
let pushes: string[] = [];
let status = 201;
const realFetch = globalThis.fetch;

const as = async (who: Tenant) => {
  mocks.ctx = who.ctx;
  mocks.session = newToken();
  await sql((db) => db.query("insert into accounts.sessions (token_hash, user_id, expires_at) values ($1, $2, now() + interval '30 days')", [hashToken(mocks.session), who.userId]));
};
function device() {
  const pair = createECDH("prime256v1");
  pair.generateKeys();
  return { endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`, p256dh: pair.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") };
}
async function makeChannel(who: Tenant, patch: object = {}) {
  const { data } = await admin.from("channels").insert({ workspace_id: who.workspaceId, platform: "instagram", mode: "live", status: "connected", external_id: `ig_${randomUUID()}`, name: "小安手作", ...patch }).select("*").single();
  return data!;
}
type Channel = Awaited<ReturnType<typeof makeChannel>>;
const say = (channel: Channel, user: string, text: string) => ingestAndProcess(admin, parseWebhook(simulateMessage(channel, { id: user, username: user }, { text })));
const fan = async (channel: Channel, user: string) => (await admin.from("contacts").select("*").eq("channel_id", channel.id).eq("external_user_id", user).single()).data!;

beforeAll(async () => {
  [a, b] = await Promise.all([tenant("小安手作"), tenant("別家")]);
});
afterAll(async () => {
  await removeTenant(a);
  await removeTenant(b);
});
beforeEach(async () => {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  vi.stubEnv("VAPID_PRIVATE_KEY", JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey)));
  vi.stubEnv("APP_URL", "https://liaoshu.test");
  Object.assign(mocks, { mail: [], mailFails: false });
  [pushes, status] = [[], 201];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith("https://fcm.")) return realFetch(input, init);
    pushes.push(url);
    return new Response(null, { status });
  });
  // 其他測試留下來的不算
  await admin.from("contacts").update({ waiting_notified_at: new Date().toISOString() }).not("waiting_since", "is", null);
  await admin.from("push_devices").delete().in("user_id", [a.userId, b.userId]);
  await as(a);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("等你回覆", () => {
  it("沒有規則能回的訊息會排進清單並通知；半小時內再傳不重複，隔久了再通知一次", async () => {
    const [channel, target] = [await makeChannel(a), device()];
    expect(await savePushAction(target)).toMatchObject({ ok: true });
    await say(channel, "amy", "在嗎");
    expect(await fan(channel, "amy")).toMatchObject({ waiting_reason: "message", needs_human: false });
    expect(await notifyWaiting(admin)).toBe(1);
    expect(pushes).toEqual([target.endpoint]);
    // 沒有說要找真人就不寄信
    expect(mocks.mail).toEqual([]);

    const first = await fan(channel, "amy");
    await say(channel, "amy", "哈囉？");
    expect(await notifyWaiting(admin)).toBe(0);
    await admin.from("contacts").update({ waiting_notified_at: new Date(Date.now() - 31 * 60_000).toISOString() }).eq("id", first.id);
    await say(channel, "amy", "還在嗎");
    expect(await notifyWaiting(admin)).toBe(1);
    // 等了多久從第一則算
    expect((await fan(channel, "amy")).waiting_since).toBe(first.waiting_since);
  });

  it("好幾位同時在等，合成一則；模擬帳號不通知", async () => {
    const [channel, simulated] = [await makeChannel(a), await makeChannel(a, { mode: "simulated" })];
    await savePushAction(device());
    for (const user of ["u1", "u2", "u3"]) await say(channel, user, "在嗎");
    await say(simulated, "sim", "在嗎");
    expect((await fan(simulated, "sim")).waiting_reason).toBe("message");
    expect(await notifyWaiting(admin)).toBe(3);
    expect(pushes).toHaveLength(1);
  });

  it("全部沒送成功時排程再試；等超過一小時就不再試", async () => {
    const channel = await makeChannel(a);
    await savePushAction(device());
    status = 500;
    vi.spyOn(console, "error").mockImplementation(() => {});
    await say(channel, "amy", "在嗎");
    expect(await notifyWaiting(admin)).toBe(0);
    expect((await fan(channel, "amy")).waiting_notified_at).toBeNull();
    await admin.from("contacts").update({ waiting_since: new Date(Date.now() - 2 * 3600_000).toISOString() }).eq("channel_id", channel.id);
    await notifyWaiting(admin);
    expect((await fan(channel, "amy")).waiting_notified_at).not.toBeNull();
  });

  it("按「不用回覆」就移除；別家的人按了沒有用", async () => {
    const channel = await makeChannel(a);
    await say(channel, "amy", "在嗎");
    const { id } = await fan(channel, "amy");
    mocks.ctx = b.ctx;
    expect((await markHandledAction(id)).error).toBeTruthy();
    expect((await fan(channel, "amy")).waiting_reason).toBe("message");
    mocks.ctx = a.ctx;
    expect(await markHandledAction(id)).toMatchObject({ ok: true });
    expect(await fan(channel, "amy")).toMatchObject({ waiting_since: null, waiting_reason: null });
  });

  it("交還給自動回覆時，還有草稿的繼續等確認", async () => {
    const channel = await makeChannel(a);
    await say(channel, "amy", "在嗎");
    const { id } = await fan(channel, "amy");
    await admin.rpc("save_ai_draft", { p_contact: id, p_reply_to: "m1", p_question: "在嗎", p_asked_at: new Date().toISOString(), p_body: "在", p_reason: "mode", p_topic: null as never });
    await setNeedsHumanAction(id, true);
    await setNeedsHumanAction(id, false);
    expect((await fan(channel, "amy")).waiting_reason).toBe("draft");
  });

  it("放了一個月的草稿與等待會清掉，粉絲的原話不繼續留著", async () => {
    const channel = await makeChannel(a);
    await say(channel, "amy", "在嗎");
    const { id } = await fan(channel, "amy");
    await admin.rpc("save_ai_draft", { p_contact: id, p_reply_to: "m1", p_question: "在嗎", p_asked_at: new Date().toISOString(), p_body: "在", p_reason: "mode", p_topic: null as never });
    const old = new Date(Date.now() - 31 * 24 * 3600_000).toISOString();
    await admin.from("ai_drafts").update({ created_at: old }).eq("contact_id", id);
    await admin.from("contacts").update({ waiting_since: old }).eq("id", id);
    await purgeExpiredRecords(admin);
    expect((await admin.from("ai_drafts").select("id").eq("contact_id", id)).data).toEqual([]);
    expect((await fan(channel, "amy")).waiting_since).toBeNull();
  });
});

describe("收通知的裝置", () => {
  it("登出後不再收到；同一台換人登入只通知新的人", async () => {
    const [mine, target] = [await makeChannel(a), device()];
    await savePushAction(target);
    await signOut(mocks.session, admin);
    await say(mine, "amy", "在嗎");
    await notifyWaiting(admin);
    expect(pushes).toEqual([]);

    await as(a);
    await savePushAction(target);
    await as(b);
    await savePushAction(target);
    await say(mine, "ben", "在嗎");
    await notifyWaiting(admin);
    expect(pushes).toEqual([]);
    await say(await makeChannel(b), "cat", "在嗎");
    await notifyWaiting(admin);
    expect(pushes).toEqual([target.endpoint]);
  });

  it("已經移除的裝置會清掉；一個人最多 5 台", async () => {
    const channel = await makeChannel(a);
    for (let i = 0; i < 6; i += 1) await savePushAction(device());
    const count = async () => (await admin.from("push_devices").select("id").eq("user_id", a.userId)).data!.length;
    expect(await count()).toBe(5);
    status = 410;
    await say(channel, "amy", "在嗎");
    await notifyWaiting(admin);
    expect(await count()).toBe(0);
  });

  it("只收已知推播服務的網址，別人的裝置不能測試也不能關", async () => {
    expect((await savePushAction({ ...device(), endpoint: "https://127.0.0.1/x" })).error).toBe(t.push.unsupported);
    const target = device();
    await savePushAction(target);
    expect(await testPushAction(target.endpoint)).toMatchObject({ ok: true });
    await as(b);
    expect((await testPushAction(target.endpoint)).error).toBeTruthy();
    await removePushAction(target.endpoint);
    expect(pushes).toHaveLength(1);
    expect((await admin.from("push_devices").select("user_id").eq("endpoint", target.endpoint)).data).toEqual([{ user_id: a.userId }]);
    expect((await a.client.from("push_devices").select("id")).error).not.toBeNull();
    await as(a);
    expect(await removePushAction(target.endpoint)).toMatchObject({ ok: true });
  });
});
