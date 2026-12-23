import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { audienceAction, sendBroadcastAction, stopBroadcastAction, testNewsletterAction } from "@/app/actions/broadcasts";
import { unsubscribeAction } from "@/app/actions/unsubscribe";
import { POST as oneClick } from "@/app/api/unsubscribe/route";
import { POST as webhook } from "@/app/api/webhooks/resend/route";
import { t } from "@/i18n/app";
import { sendBroadcasts } from "@/lib/broadcast/send";
import { retryPauseNotices } from "@/lib/email/events";
import { readUnsubscribeToken, unsubscribeToken } from "@/lib/email/newsletter";
import { leftUnfinished, withSubrequests } from "@/lib/subrequests";
import { admin, join, newPage, removeTenant, sql, tenant, type Tenant } from "./helpers/db";

// 電子報：依標籤寄出、每封都能退訂、退信與檢舉自動停寄、比例太高時暫停（AC12、AC13）。寄信服務是假的。

const mocks = vi.hoisted(() => ({ later: null as null | (() => Promise<unknown>), ctx: null as unknown }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void (mocks.later = run) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", () => ({ requireContext: async () => mocks.ctx }));

const text = t.broadcasts;
const SECRET = `whsec_${randomBytes(24).toString("base64")}`;
type Mail = { from: string; to: string[]; subject: string; html: string; text: string; reply_to: string; headers: Record<string, string>; tags: { name: string; value: string }[] };
type Call = { path: string; key: string | null; mails: Mail[] };

let a: Tenant;
let b: Tenant;
let calls: Call[];
let answer: (call: Call) => Response | Error;
beforeAll(async () => {
  [a, b] = await Promise.all([tenant("小安美妝", "free"), tenant("別家", "free")]);
});
afterAll(async () => {
  await removeTenant(a);
  await removeTenant(b);
});
beforeEach(() => {
  mocks.ctx = a.ctx;
  mocks.later = null;
  calls = [];
  answer = () => Response.json({ data: [] });
  for (const [name, value] of Object.entries({ RESEND_API_KEY: "re_test", MAIL_FROM: "hello@mail.example", NEWSLETTER_FROM: "news@news.example", NEWSLETTER_DAILY_LIMIT: "10000", RESEND_WEBHOOK_SECRET: SECRET, APP_URL: "https://liaoshu.test" })) vi.stubEnv(name, value);
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.host !== "api.resend.com") return real(input, init);
    const body = JSON.parse(String(init!.body));
    const call = { path: url.pathname, key: new Headers(init!.headers).get("idempotency-key"), mails: [body].flat() as Mail[] };
    calls.push(call);
    const result = answer(call);
    if (result instanceof Error) throw result;
    return result;
  });
});
afterEach(async () => {
  for (const id of [a.workspaceId, b.workspaceId]) {
    await admin.from("broadcasts").delete().eq("workspace_id", id);
    await admin.from("people").delete().eq("workspace_id", id);
    await admin.from("email_pauses").delete().eq("workspace_id", id);
  }
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const address = () => `fan-${randomUUID().slice(0, 12)}@example.test`;
/** 一位驗證過 Email 的粉絲 */
async function fan(tags: string[] = [], email = address(), workspaceId = a.workspaceId) {
  const { data: person } = await admin.from("people").insert({ workspace_id: workspaceId, tags, first_reachable_at: new Date().toISOString() }).select("id").single();
  const { data: point } = await admin
    .from("contact_points")
    .insert({ workspace_id: workspaceId, person_id: person!.id, kind: "email", value: email, value_key: email, verified_at: new Date(Date.now() - 60_000).toISOString() })
    .select("id")
    .single();
  return { email, point: point!.id, person: person!.id };
}
const fans = (n: number) => Promise.all(Array.from({ length: n }, () => fan()));
const draft = (patch: object = {}) => ({ kind: "email" as const, id: randomUUID(), tag: "", expected: 1, subject: "新課程", body: "嗨\n\n看 https://a.example/x?b=1&c=2", button: null, address: "台北市某路 1 號", ...patch });
const load = async (id: string) => (await admin.from("broadcasts").select("status, total, sent, failed, bounced, complained, error").eq("id", id).single()).data!;
const point = async (id: string) => (await admin.from("contact_points").select("opted_out_at, stop_reason").eq("id", id).single()).data!;
const hoursAgo = (n: number) => new Date(Date.now() - n * 3600_000).toISOString();
const retryable = (id: string) => admin.from("broadcast_recipients").update({ sending_at: new Date(Date.now() - 3 * 60_000).toISOString() }).eq("broadcast_id", id);
async function send(patch: object = {}, now = true) {
  const input = draft(patch);
  expect(await sendBroadcastAction(input)).toEqual({ ok: true });
  if (now) await mocks.later!();
  return input.id;
}
async function event(type: string, to: string, tags: object = {}, { secret = SECRET, at = Date.now(), bounce = "Permanent", created = Date.now() } = {}) {
  const body = JSON.stringify({ type, created_at: new Date(created).toISOString(), data: { to: [to], tags, bounce: { type: bounce } } });
  const [id, timestamp] = ["msg_1", String(Math.floor(at / 1000))];
  const signature = createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`${id}.${timestamp}.${body}`).digest("base64");
  const response = await webhook(new Request("https://liaoshu.test/api/webhooks/resend", { method: "POST", body, headers: { "svix-id": id, "svix-timestamp": timestamp, "svix-signature": `v1,AAAA v1,${signature}` } }));
  return response.status;
}
const from = (id: string, f: { point: string }) => ({ broadcast: id, point: f.point });

describe("寄電子報", () => {
  it("AC12：只寄給有標籤、沒退訂的人；每封都有自己的退訂連結、寄件資料與按鈕", async () => {
    const [yes, , out] = [await fan(["咖啡"]), await fan(["茶"]), await fan(["咖啡"])];
    await unsubscribeAction(unsubscribeToken(out.point));
    expect(await audienceAction({ channelId: null, tag: "咖啡" })).toEqual({ count: 1, quota: { limit: 1000, used: 0 } });
    const id = await send({ tag: "咖啡", button: { title: "看活動", url: "https://liaoshu.test/p/abc" } });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ path: "/emails/batch", key: `news/${id}/0` });
    const [mail] = calls[0].mails;
    const link = `https://liaoshu.test/u/${unsubscribeToken(yes.point)}`;
    expect(mail).toMatchObject({ to: [yes.email], subject: "新課程", reply_to: a.email, tags: [{ name: "broadcast", value: id }, { name: "point", value: yes.point }] });
    expect(mail.from).toMatch(/^"小安美妝（透過.*<news@news\.example>$/);
    expect(mail.html).toContain(`href="${link}"`);
    expect(mail.html).toContain('href="https://a.example/x?b=1&amp;c=2"');
    expect(mail.html).toContain("台北市某路 1 號");
    expect(mail.text).toContain(link);
    expect(mail.text).toContain("看活動：https://liaoshu.test/p/abc");
    expect(mail.headers).toEqual({ "List-Unsubscribe": `<https://liaoshu.test/api/unsubscribe?t=${unsubscribeToken(yes.point)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    expect(await load(id)).toMatchObject({ status: "done", total: 1, sent: 1, error: null });
    expect(await audienceAction({ channelId: null, tag: "咖啡" })).toMatchObject({ quota: { used: 1 } });
    expect((await admin.from("workspaces").select("mail_address").eq("id", a.workspaceId).single()).data!.mail_address).toBe("台北市某路 1 號");
  });

  it("內容裡的 HTML 會變成純文字，寄件人名稱不能夾帶別的地址", async () => {
    await fan();
    await send({ body: `<script>alert(1)</script>\n"><img src=x>`, subject: "嗨\r\nBcc: x@evil.test" });
    const [mail] = calls[0].mails;
    expect(mail.html).not.toMatch(/<script|<img/);
    expect(mail.subject).not.toMatch(/[\r\n]/);
  });

  it("AC12：信箱軟體的一鍵退訂和網頁上的按鈕都立即生效，還在排隊的信也不寄；別的商家不受影響", async () => {
    const email = address();
    const [first, second, theirs] = [await fan([], email), await fan(), await fan([], email, b.workspaceId)];
    const input = draft({ expected: 2 });
    await sendBroadcastAction(input);
    const press = (token: string) => oneClick(new Request(`https://liaoshu.test/api/unsubscribe?t=${token}`, { method: "POST", body: "List-Unsubscribe=One-Click" }));
    expect((await press(unsubscribeToken(first.point))).status).toBe(200);
    await mocks.later!();
    expect(calls.flatMap((c) => c.mails.flatMap((m) => m.to))).toEqual([second.email]);
    expect(await point(first.point)).toMatchObject({ opted_out_at: expect.any(String), stop_reason: "unsubscribed" });
    expect((await point(theirs.point)).opted_out_at).toBeNull();
    // 猜別人的編號沒有用
    const forged = unsubscribeToken(second.point).slice(0, 32) + unsubscribeToken(first.point).slice(32);
    expect((await press(forged)).status).toBe(400);
    expect(await unsubscribeAction(forged)).toEqual({ ok: false });
    expect((await point(second.point)).opted_out_at).toBeNull();
    expect(readUnsubscribeToken(unsubscribeToken(second.point))).toBe(second.point);
  });

  it("退訂後再次參加活動並同意，才會重新收到", async () => {
    const page = await newPage(a.workspaceId);
    const email = address();
    const person = await join(page, email);
    const { data } = await admin.from("contact_points").select("id").eq("person_id", person).single();
    await unsubscribeAction(unsubscribeToken(data!.id));
    expect(await audienceAction({ channelId: null, tag: "" })).toMatchObject({ count: 0 });
    await join(await newPage(a.workspaceId), email);
    expect(await point(data!.id)).toEqual({ opted_out_at: null, stop_reason: null });
  });

  it("斷線時用同一個代碼重寄；中間有人退訂，寄信服務說內容不同也算寄過了", async () => {
    const [gone] = await fans(2);
    answer = () => new Error("offline");
    const id = await send({ expected: 2 });
    expect(await load(id)).toMatchObject({ status: "sending", sent: 0 });
    await unsubscribeAction(unsubscribeToken(gone.point));
    await admin.from("broadcast_recipients").update({ sending_at: new Date(Date.now() - 3 * 60_000).toISOString() }).eq("broadcast_id", id);
    answer = () => Response.json({ name: "invalid_idempotent_request" }, { status: 409 });
    await sendBroadcasts(admin);
    expect(calls.map((c) => c.key)).toEqual([`news/${id}/0`, `news/${id}/0`]);
    expect(await load(id)).toMatchObject({ status: "done", sent: 1, error: null });
  });

  it("寄信服務今天的額度用完：不算失敗，一小時後再寄；一直不行會寫明原因", async () => {
    await fan();
    answer = () => Response.json({ name: "daily_quota_exceeded" }, { status: 429 });
    const id = await send();
    expect(await load(id)).toMatchObject({ status: "sending", failed: 0, error: expect.stringContaining("每小時") });
    await sendBroadcasts(admin);
    expect(calls).toHaveLength(1);
    const again = () => admin.from("broadcast_recipients").update({ sending_at: new Date(Date.now() - 3 * 60_000).toISOString() }).eq("broadcast_id", id);
    await again();
    await admin.from("broadcasts").update({ created_at: new Date(Date.now() - 73 * 3600_000).toISOString() }).eq("id", id);
    await sendBroadcasts(admin);
    expect(await load(id)).toMatchObject({ status: "failed", failed: 1 });
  });

  it("寄太快被擋：等一下再寄一次，還是不行就晚點再寄，不算失敗", async () => {
    await fan();
    let n = 0;
    answer = () => (n++ === 0 ? Response.json({ name: "rate_limit_exceeded" }, { status: 429 }) : Response.json({ data: [] }));
    expect(await load(await send())).toMatchObject({ status: "done", sent: 1 });
    answer = () => Response.json({ name: "rate_limit_exceeded" }, { status: 429 });
    const id = await send();
    expect(await load(id)).toMatchObject({ status: "sending", failed: 0 });
    expect((await admin.from("broadcast_recipients").select("attempts").eq("broadcast_id", id)).data).toEqual([{ attempts: 0 }]);
  });

  it("一批裡有一個地址不被接受：只有那一位失敗，其他人照樣收到，也不會收到兩次", async () => {
    const list = await fans(7);
    const bad = list[3].email;
    answer = (call) => (call.mails.some((m) => m.to[0] === bad) ? Response.json({ name: "validation_error", message: "Invalid `to` field." }, { status: 422 }) : Response.json({ data: [] }));
    const id = await send({ expected: 7 });
    await sendBroadcasts(admin);
    expect(await load(id)).toMatchObject({ status: "done", sent: 6, failed: 1 });
    const accepted = calls.filter((c) => !c.mails.some((m) => m.to[0] === bad));
    expect(accepted.flatMap((c) => c.mails.map((m) => m.to[0])).sort()).toEqual(list.map((f) => f.email).filter((e) => e !== bad).sort());
    expect(new Set(calls.map((c) => c.key)).size).toBe(calls.length);
  });

  it("全平台一天的電子報有上限，留額度給驗證信；隔天自動接著寄", async () => {
    const { count } = await admin.from("broadcast_recipients").select("contact_point_id, broadcasts!inner (kind)", { count: "exact" }).eq("broadcasts.kind", "email").gte("first_tried_at", `${new Date().toISOString().slice(0, 10)}T00:00:00Z`).limit(1);
    // 資料庫裡今天已經寄過的也算，所以從那裡往上加
    vi.stubEnv("NEWSLETTER_DAILY_LIMIT", String(count! + 2));
    await fans(3);
    const id = randomUUID();
    await admin.rpc("create_broadcast", { p_id: id, p_workspace: a.workspaceId, p_user: a.userId, p_kind: "email", p_channel: null, p_tag: null, p_subject: "x", p_body: "x", p_button: null, p_expected: 3, p_batch: 2 } as never);
    await sendBroadcasts(admin);
    expect(calls.map((c) => c.mails.length)).toEqual([2]);
    expect(await load(id)).toMatchObject({ status: "sending", sent: 2, error: expect.stringContaining("明天") });
    await admin.from("broadcast_recipients").update({ first_tried_at: hoursAgo(25) }).eq("broadcast_id", id).eq("status", "sent");
    await sendBroadcasts(admin);
    expect(await load(id)).toMatchObject({ status: "done", sent: 3, error: null });
  });

  it("沒有設定電子報的寄件地址就不開放，不會默默用驗證信的地址", async () => {
    vi.stubEnv("NEWSLETTER_FROM", "");
    expect(await audienceAction({ channelId: null, tag: "" })).toEqual({ error: text.errors.notReady });
  });

  it("一直沒有回應的，試五次就停下來並寫明不確定", async () => {
    await fan();
    answer = () => new Response("", { status: 500 });
    const id = await send();
    for (let i = 0; i < 6; i += 1) {
      await admin.from("broadcast_recipients").update({ sending_at: new Date(Date.now() - 3 * 60_000).toISOString() }).eq("broadcast_id", id);
      await sendBroadcasts(admin);
    }
    expect(calls).toHaveLength(5);
    expect(await load(id)).toMatchObject({ status: "failed", error: expect.stringContaining("不確定") });
  });

  it("分批寄；中途可以停止，別的工作區不能停", async () => {
    await fans(3);
    const id = randomUUID();
    await admin.rpc("create_broadcast", { p_id: id, p_workspace: a.workspaceId, p_user: a.userId, p_kind: "email", p_channel: null, p_tag: null, p_subject: "x", p_body: "x", p_button: null, p_expected: 3, p_batch: 1 } as never);
    const { data } = await admin.rpc("claim_broadcast_batch", { p_kind: "email" });
    const second = await admin.rpc("claim_broadcast_batch", { p_kind: "email" });
    mocks.ctx = b.ctx;
    await stopBroadcastAction(id);
    expect(await load(id)).toMatchObject({ status: "sending" });
    mocks.ctx = a.ctx;
    expect(await stopBroadcastAction(id)).toEqual({ ok: true });
    await admin.rpc("finish_broadcast_batch", { p_broadcast: id, p_batch: data![0].batch, p_result: "sent", p_error: "" });
    // 停止時正在寄、結果沒有成功的，不會再試
    await admin.rpc("finish_broadcast_batch", { p_broadcast: id, p_batch: second.data![0].batch, p_result: "retry", p_error: "稍後再試" });
    expect((await admin.from("broadcast_recipients").select("status").eq("broadcast_id", id)).data!.map((r) => r.status).toSorted()).toEqual(["sent", "skipped", "skipped"]);
    await sendBroadcasts(admin);
    expect(calls).toEqual([]);
    expect(await load(id)).toMatchObject({ status: "stopped", sent: 1, failed: 0, error: text.stoppedByYou });
  });

  it("每月額度用完就不能再寄，同時送出兩份也不會超過；沒寫標題或地址會提醒", async () => {
    await fans(2);
    await admin.from("broadcasts").insert({ id: randomUUID(), workspace_id: a.workspaceId, kind: "email", subject: "x", body: "x", total: 997, status: "done" });
    const results = await Promise.all([sendBroadcastAction(draft({ expected: 2 })), sendBroadcastAction(draft({ expected: 2 }))]);
    expect(results.filter((r) => "ok" in r)).toHaveLength(1);
    expect(results.find((r) => "error" in r)).toEqual({ error: text.emailShort(1), recount: true });
    expect(await sendBroadcastAction(draft({ subject: " " }))).toEqual({ error: text.errors.subject });
    expect(await sendBroadcastAction(draft({ address: "" }))).toEqual({ error: text.errors.address });
  });

  it("可以先寄一封給自己，不會寄給粉絲，也不算額度", async () => {
    await fan();
    const { subject, body, button, address: place } = draft();
    expect(await testNewsletterAction({ subject, body, button, address: place })).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ path: "/emails", mails: [{ to: [a.email], subject: "[試寄] 新課程" }] });
    expect(await audienceAction({ channelId: null, tag: "" })).toMatchObject({ quota: { used: 0 } });
  });

  it("沒有設定電子報的寄信服務時不開放", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    vi.stubEnv("NODE_ENV", "production");
    await fan();
    expect(await audienceAction({ channelId: null, tag: "" })).toEqual({ error: text.errors.notReady });
    expect(await sendBroadcastAction(draft())).toEqual({ error: text.errors.notReady });
  });
});

describe("交給寄信服務之前", () => {
  it("領到這一批之後才退訂或按停止的，都不寄", async () => {
    const [gone, stays] = await fans(2);
    const id = await send({ expected: 2 }, false);
    // 讀內容的時候剛好有人退訂
    const spy = vi.spyOn(admin, "from").mockImplementationOnce((table) => {
      spy.mockRestore();
      const query = admin.from(table);
      return { ...query, select: (...args: [string]) => ({ eq: (c: string, v: string) => ({ single: async () => (await unsubscribeAction(unsubscribeToken(gone.point)), query.select(...args).eq(c as never, v as never).single()) }) }) } as never;
    });
    await sendBroadcasts(admin);
    expect(calls.flatMap((c) => c.mails.flatMap((m) => m.to))).toEqual([stays.email]);
    expect(await load(id)).toMatchObject({ status: "done", sent: 1 });

    calls = [];
    const second = await send({}, false);
    const { data } = await admin.rpc("claim_broadcast_batch", { p_kind: "email" });
    await stopBroadcastAction(second);
    expect((await admin.rpc("confirm_broadcast_batch", { p_broadcast: second, p_batch: data![0].batch })).data).toEqual([]);
  });

  it("重送期限從這一批第一次送出算，不是從建立的時候算", async () => {
    await fan();
    answer = () => new Error("offline");
    const id = await send({}, false);
    await admin.from("broadcasts").update({ created_at: hoursAgo(30) }).eq("id", id);
    await sendBroadcasts(admin);
    await retryable(id);
    await sendBroadcasts(admin);
    expect(calls).toHaveLength(2);
    await retryable(id);
    await admin.from("broadcast_recipients").update({ first_tried_at: hoursAgo(24) }).eq("broadcast_id", id);
    await sendBroadcasts(admin);
    expect(calls).toHaveLength(2);
    expect(await load(id)).toMatchObject({ status: "failed", error: expect.stringContaining("不確定") });
  });

  it("在免費版的執行限制裡，一次只組一批信，並記得還有沒寄完的", async () => {
    await fans(2);
    const id = randomUUID();
    await admin.rpc("create_broadcast", { p_id: id, p_workspace: a.workspaceId, p_user: a.userId, p_kind: "email", p_channel: null, p_tag: null, p_subject: "x", p_body: "x", p_button: null, p_expected: 2, p_batch: 1 } as never);
    const round = () => withSubrequests(async () => [await sendBroadcasts(admin), leftUnfinished()]);
    expect([await round(), await round(), await round()]).toEqual([[1, true], [1, true], [0, false]]);
  });

  it("每次都在寫回結果之前中斷的，也只試五次", async () => {
    await fan();
    const id = await send({}, false);
    await admin.from("broadcast_recipients").update({ attempts: 5, first_tried_at: hoursAgo(1) }).eq("broadcast_id", id);
    await sendBroadcasts(admin);
    expect(calls).toEqual([]);
    expect(await load(id)).toMatchObject({ status: "failed" });
  });

  it("少了退信通知的密鑰就不開放電子報；少了簽章密鑰不會產生猜得到的連結", async () => {
    vi.stubEnv("RESEND_WEBHOOK_SECRET", "");
    expect(await audienceAction({ channelId: null, tag: "" })).toEqual({ error: text.errors.notReady });
    vi.stubEnv("TOKEN_ENCRYPTION_KEY", "");
    expect(() => unsubscribeToken(randomUUID())).toThrow();
  });
});

describe("退信與檢舉", () => {
  it("AC13：退信和檢舉的信箱立刻停寄，包括別的工作區；同一個通知重送不會重複算", async () => {
    const email = address();
    const [one, two, theirs] = [await fan([], email), await fan(), await fan([], email, b.workspaceId)];
    const id = await send({ expected: 2 });
    expect(await event("email.bounced", one.email, from(id, one))).toBe(200);
    expect(await event("email.bounced", one.email, from(id, one))).toBe(200);
    expect(await event("email.complained", two.email, from(id, two))).toBe(200);
    expect(await load(id)).toMatchObject({ sent: 2, bounced: 1, complained: 1 });
    expect((await point(one.point)).stop_reason).toBe("bounced");
    expect((await point(two.point)).stop_reason).toBe("complained");
    // 別的商家只知道寄不到，不知道原因
    expect((await point(theirs.point)).stop_reason).toBe("unreachable");
    expect(await audienceAction({ channelId: null, tag: "" })).toMatchObject({ count: 0 });
  });

  it("簽章不對、太舊的通知不處理；暫時退信不停寄；舊通知不會蓋掉之後的重新同意", async () => {
    const f = await fan();
    expect(await event("email.bounced", f.email, {}, { secret: `whsec_${randomBytes(24).toString("base64")}` })).toBe(401);
    expect(await event("email.bounced", f.email, {}, { at: Date.now() - 10 * 60_000 })).toBe(401);
    expect(await event("email.bounced", f.email, {}, { bounce: "Transient" })).toBe(200);
    expect(await event("email.bounced", f.email, {}, { created: Date.now() - 3600_000 })).toBe(200);
    expect(await event("email.delivered", f.email)).toBe(200);
    expect((await point(f.point)).opted_out_at).toBeNull();
  });

  it("退信通知比寄送結果先到，人數還是對的", async () => {
    const f = await fan();
    answer = () => Response.json({ data: [] });
    const input = draft();
    await sendBroadcastAction(input);
    const { data } = await admin.rpc("claim_broadcast_batch", { p_kind: "email" });
    await event("email.bounced", f.email, from(input.id, f));
    await admin.rpc("finish_broadcast_batch", { p_broadcast: input.id, p_batch: data![0].batch, p_result: "sent", p_error: "" });
    expect(await load(input.id)).toMatchObject({ status: "done", sent: 1, bounced: 1 });
  });

  it("斷線後以為沒寄成功，之後收到檢舉：照樣算進去", async () => {
    const f = await fan();
    answer = () => new Error("offline");
    const id = await send();
    await event("email.complained", f.email, from(id, f));
    expect(await load(id)).toMatchObject({ status: "done", sent: 1, complained: 1 });
    await retryable(id);
    await sendBroadcasts(admin);
    expect(calls).toHaveLength(1);
  });

  it("兩份電子報同時收到退信，門檻照樣算得到；暫停的同時按下送出，也不會寄出去", async () => {
    for (let round = 0; round < 6; round += 1) {
      const list = await fans(5);
      const [one, two] = [await send({ expected: 99 }), await send({ expected: 99 })];
      for (const f of list.slice(0, 3)) await event("email.bounced", f.email, from(one, f));
      const waiting = draft({ expected: 99 });
      await Promise.all([event("email.bounced", list[3].email, from(one, list[3])), event("email.bounced", list[4].email, from(two, list[4])), sendBroadcastAction(waiting)]);
      expect((await admin.from("email_pauses").select("reason").eq("workspace_id", a.workspaceId)).data).toHaveLength(1);
      expect((await admin.from("broadcasts").select("id").eq("workspace_id", a.workspaceId).eq("status", "sending")).data).toEqual([]);
      await admin.from("email_pauses").delete().eq("workspace_id", a.workspaceId);
      await admin.from("broadcasts").delete().eq("workspace_id", a.workspaceId);
      await admin.from("people").delete().eq("workspace_id", a.workspaceId);
    }
  });

  it("暫停通知沒寄成功，排程會再寄；寄成功後不再寄", async () => {
    await admin.from("email_pauses").insert({ workspace_id: a.workspaceId, reason: "complained" });
    answer = () => new Response("", { status: 500 });
    await retryPauseNotices(admin);
    answer = () => Response.json({ id: "x" });
    calls = [];
    await retryPauseNotices(admin);
    expect(calls.flatMap((c) => c.mails).filter((m) => m.to[0] === a.email)).toMatchObject([{ subject: text.pausedMail(true).subject }]);
    calls = [];
    await retryPauseNotices(admin);
    // 本機可能留有別的工作區的通知，只看這一家
    expect(calls.flatMap((c) => c.mails).filter((m) => m.to[0] === a.email)).toEqual([]);
  });

  it("平台管理員很多時，退信回報當下的暫停通知也有人數上限，擁有者一定收得到", async () => {
    const shop = await tenant("管理員很多");
    const bosses = await sql((db) => db.query<{ id: string }>("insert into accounts.users (email, verified_at) select 'boss-' || gen_random_uuid() || '@example.test', now() from generate_series(1, 50) returning id"));
    const ids = bosses.rows.map((row) => row.id);
    await sql((db) => db.query("insert into public.platform_admins (user_id) select unnest($1::uuid[])", [ids]));
    const before = mocks.ctx;
    mocks.ctx = shop.ctx;
    try {
      const list = await Promise.all(Array.from({ length: 5 }, () => fan([], address(), shop.workspaceId)));
      const id = await send({ expected: 5 });
      calls = [];
      for (const f of list) await event("email.bounced", f.email, from(id, f));
      const notices = calls.flatMap((c) => c.mails);
      expect(notices).toHaveLength(30);
      expect(notices.filter((m) => m.to[0] === shop.email)).toHaveLength(1);
      expect((await admin.from("email_pauses").select("notified_at").eq("workspace_id", shop.workspaceId).single()).data!.notified_at).not.toBeNull();
    } finally {
      mocks.ctx = before;
      await sql((db) => db.query("delete from accounts.users where id = any($1::uuid[])", [ids]));
      await removeTenant(shop);
    }
  });

  it("AC13：退信太多時自動暫停這個工作區並通知，正在寄的也停下來；別的工作區照常；恢復後重新計算", async () => {
    const list = await fans(6);
    const id = await send({ expected: 6 });
    const waiting = draft({ expected: 6 });
    await sendBroadcastAction(waiting);
    calls = [];
    for (const f of list.slice(0, 4)) await event("email.bounced", f.email, from(id, f));
    expect(calls).toEqual([]);
    await event("email.bounced", list[4].email, from(id, list[4]));
    const notices = calls.flatMap((c) => c.mails);
    expect(notices.filter((m) => m.to[0] === a.email)).toHaveLength(1);
    expect(notices[0].subject).toBe(text.pausedMail(false).subject);
    expect(await load(waiting.id)).toMatchObject({ status: "stopped", sent: 0 });
    expect((await a.client.from("email_pauses").select("reason")).data).toEqual([{ reason: "bounced" }]);
    expect((await b.client.from("email_pauses").select("reason")).data).toEqual([]);
    expect(await sendBroadcastAction(draft())).toEqual({ error: text.paused });

    mocks.ctx = b.ctx;
    await fan([], address(), b.workspaceId);
    await send();
    mocks.ctx = a.ctx;
    // 恢復時間用本機時鐘寫、電子報建立時間用資料庫時鐘，可能差幾十毫秒：舊的往前移，前後才分得清楚
    await admin.from("broadcasts").update({ created_at: new Date(Date.now() - 3600_000).toISOString() }).eq("workspace_id", a.workspaceId);
    await admin.from("email_pauses").update({ released_at: new Date().toISOString() }).eq("workspace_id", a.workspaceId);
    const again = await send();
    await event("email.bounced", list[5].email, from(again, list[5]));
    expect((await a.client.from("email_pauses").select("released_at").single()).data!.released_at).not.toBeNull();
  });

  it("寄信服務因為以前的紀錄沒寄出時，算沒寄到，不算這個商家的退信", async () => {
    const f = await fan();
    const id = await send();
    await event("email.suppressed", f.email, from(id, f));
    expect(await load(id)).toMatchObject({ status: "failed", sent: 0, failed: 1, bounced: 0 });
    expect((await point(f.point)).opted_out_at).not.toBeNull();
  });
});
