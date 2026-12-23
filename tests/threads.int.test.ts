import { createHmac, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendAgentReplyAction } from "@/app/actions/contacts";
import { POST as deletion } from "@/app/api/meta/data-deletion/route";
import { GET as verify, POST } from "@/app/api/webhooks/threads/route";
import { t } from "@/i18n/app";
import { listComments } from "@/lib/comment-log";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { deliverQueued } from "@/lib/engine/deliver";
import { ingestAndProcess } from "@/lib/engine/process";
import { connectAccounts } from "@/lib/meta/connect";
import { buildLoginUrl, metaConfigured } from "@/lib/meta/oauth";
import { signPayload } from "@/lib/meta/webhook";
import { openPages } from "@/lib/pages/lists";
import { parseSimulated, simulateComment } from "@/lib/sim";
import { refreshThreadsTokens } from "@/lib/threads/refresh";
import { parseThreadsWebhook } from "@/lib/threads/webhook";
import { subrequestsUsed, withSubrequests } from "@/lib/subrequests";
import { admin, newPage, removeTenant, tenant, type Tenant } from "./helpers/db";

// Threads 回覆進收件匣、公開回覆（AC21）。回應格式照官方文件寫，真實帳號還沒驗證過。

const mocks = vi.hoisted(() => ({ ctx: null as unknown, later: null as null | (() => Promise<unknown>) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void (mocks.later = run) }));
vi.mock("@/lib/auth", () => ({ requireContext: async () => mocks.ctx }));

type Call = { method: string; path: string; params: Record<string, string> };
type Answer = (call: Call) => { status?: number; json: unknown } | "offline" | undefined;
const realFetch = globalThis.fetch;
/** 假的 Threads：發佈過的內容再發佈一次，回傳同一則（文件寫的行為） */
function fakeThreads(answer: Answer = () => undefined) {
  const calls: Call[] = [];
  const posted = new Map<string, string>();
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.hostname !== "graph.threads.com") return realFetch(input, init);
    const call = { method: init?.method ?? "GET", path: url.pathname, params: Object.fromEntries(init?.body ? new URLSearchParams(String(init.body)) : url.searchParams) };
    calls.push(call);
    const publish = () => {
      const { creation_id: container } = call.params;
      if (!posted.has(container)) posted.set(container, `post_${posted.size + 1}`);
      return { id: posted.get(container) };
    };
    const result = answer(call);
    // 斷線時 Threads 可能已經收下了
    if (call.path.endsWith("/threads_publish") && result !== undefined) publish();
    if (result === "offline") throw new TypeError("fetch failed");
    if (result) return Response.json(result.json, { status: result.status ?? 200 });
    if (call.path.endsWith("/threads_publish")) return Response.json(publish());
    if (call.path.endsWith("/threads")) return Response.json({ id: `box_${randomUUID()}` });
    return Response.json({ status: "FINISHED" });
  });
  return { calls, posted };
}

let a: Tenant;
let b: Tenant;
const id = () => String(Math.floor(Math.random() * 1e15));
beforeAll(async () => {
  [a, b] = await Promise.all([tenant("小安手作"), tenant("別家")]);
});
afterAll(async () => {
  await removeTenant(a);
  await removeTenant(b);
});
beforeEach(() => {
  mocks.ctx = a.ctx;
  mocks.later = null;
  for (const [key, value] of Object.entries({ THREADS_APP_ID: "th-app", THREADS_APP_SECRET: "th-secret", META_APP_SECRET: "meta-secret", META_WEBHOOK_VERIFY_TOKEN: "v", APP_URL: "https://liaoshu.test" })) vi.stubEnv(key, value);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function channel(patch: object = {}) {
  const { data, error } = await admin
    .from("channels")
    .insert({ workspace_id: a.workspaceId, platform: "threads", mode: "live", external_id: id(), name: "小安", username: "little.an", ...patch })
    .select("*")
    .single();
  if (error) throw error;
  await admin.from("channel_secrets").insert({ channel_id: data.id, access_token_enc: encryptSecret("th-token") });
  return data;
}
const event = (owner: string, value: object = {}) => ({
  app_id: "th-app",
  topic: "moderate",
  target_id: "1",
  values: { field: "replies", value: { id: id(), username: "Amy", text: "哪裡買得到？", permalink: "https://www.threads.com/@amy/post/x", replied_to: { id: "p1" }, root_post: { id: "p1", owner_id: owner, username: "little.an" }, timestamp: new Date().toISOString(), ...value } },
});
const post = (body: unknown, secret = "th-secret") => {
  const raw = JSON.stringify(body);
  return POST(new Request("https://liaoshu.test/api/webhooks/threads", { method: "POST", body: raw, headers: { "x-hub-signature-256": signPayload(raw, secret) } }));
};
async function fanOf(channelId: string, name = "amy") {
  const { data } = await admin.from("contacts").select("*").eq("channel_id", channelId).eq("external_user_id", name).maybeSingle();
  return data && { ...data, messages: (await admin.from("messages").select("*").eq("contact_id", data.id).order("created_at")).data! };
}
const reply = (contactId: string, messageId: string, text = "留言區第一則有連結") => {
  const form = new FormData();
  for (const [key, value] of Object.entries({ contactId, messageId, text })) form.set(key, value);
  return sendAgentReplyAction({}, form);
};
/** 一位粉絲回覆了貼文，已經在收件匣裡 */
async function waiting(patch: object = {}) {
  const ch = await channel(patch);
  await ingestAndProcess(admin, parseThreadsWebhook(event(ch.external_id)));
  const fan = (await fanOf(ch.id))!;
  return { ch, fan, message: fan.messages[0] };
}
const sentTo = async (contactId: string) => (await admin.from("messages").select("*").eq("contact_id", contactId).eq("direction", "out").order("created_at")).data!;

describe("收到回覆", () => {
  it("簽章用 Threads 或 Meta 的密鑰都收，其他拒絕；重送只算一次", async () => {
    const ch = await channel();
    const body = event(ch.external_id);
    expect((await post(body, "wrong")).status).toBe(401);
    expect((await post(body)).status).toBe(200);
    await mocks.later!();
    expect((await post(body, "meta-secret")).status).toBe(200);
    const fan = (await fanOf(ch.id))!;
    expect(fan).toMatchObject({ username: "amy", waiting_reason: "message" });
    expect(fan.waiting_since && fan.last_inbound_at).toBeTruthy();
    expect(fan.messages).toHaveLength(1);
    expect(fan.messages[0]).toMatchObject({ kind: "comment", body: "哪裡買得到？", payload: { permalink: "https://www.threads.com/@amy/post/x" } });
    // 不會自動回，也不混進自動留言回覆的紀錄
    expect(await sentTo(fan.id)).toEqual([]);
    expect((await listComments(a.client, a.workspaceId, null, 1)).rows.filter((r) => r.channel_id === ch.id)).toEqual([]);
    const hello = await verify(new Request("https://liaoshu.test/api/webhooks/threads?hub.mode=subscribe&hub.verify_token=v&hub.challenge=42"));
    expect(await hello.text()).toBe("42");
  });

  it("授權失效、還沒重新連結時，粉絲的回覆照樣收進來", async () => {
    const { fan } = await waiting({ status: "error" });
    expect(fan.messages).toHaveLength(1);
  });

  it("自己的回覆、別的欄位、看不懂的內容都略過；網址只收 Threads 的", async () => {
    expect(parseThreadsWebhook(event("1", { username: "Little.An" }))).toEqual([]);
    expect(parseThreadsWebhook({ values: { field: "mentions", value: { id: "1" } } })).toEqual([]);
    for (const body of [null, [], {}, { values: null }, { values: { field: "replies", value: { id: "1", username: "x" } } }]) expect(parseThreadsWebhook(body)).toEqual([]);
    for (const permalink of ["javascript:alert(1)", "https://threads.com.evil.test/x", "http://www.threads.com/x"]) expect(parseThreadsWebhook(event("1", { permalink }))[0].permalink).toBeNull();
    const ch = await channel();
    // 事件裡沒有貼文主人的名稱時，用帳號設定裡的名稱認
    await ingestAndProcess(admin, parseThreadsWebhook(event(ch.external_id, { username: "little.an", root_post: { id: "p1", owner_id: ch.external_id } })));
    expect(await fanOf(ch.id, "little.an")).toBeNull();
  });
});

describe("公開回覆", () => {
  it("先建立內容再發佈，回在指定的那則底下，然後從等你回覆移除", async () => {
    const { fan, message } = await waiting();
    const { calls } = fakeThreads();
    expect(await reply(fan.id, message.id)).toMatchObject({ ok: true });
    expect(calls.map((c) => `${c.method} ${c.path.replace(/box_.*/, "box")}`)).toEqual(["POST /v1.0/me/threads", "GET /v1.0/box", "POST /v1.0/me/threads_publish"]);
    expect(calls[0].params).toEqual({ media_type: "TEXT", text: "留言區第一則有連結", reply_to_id: message.external_id, access_token: "th-token" });
    expect((await sentTo(fan.id))[0]).toMatchObject({ kind: "public_reply", source: "agent", status: "sent", external_id: "post_1" });
    expect((await admin.from("contacts").select("waiting_since").eq("id", fan.id).single()).data!.waiting_since).toBeNull();
  });

  it("發佈時斷線：重試用同一份內容，Threads 上只會有一則", async () => {
    const { fan, message } = await waiting();
    let broken = true;
    const { calls, posted } = fakeThreads((call) => (call.path.endsWith("/threads_publish") && broken ? "offline" : undefined));
    await reply(fan.id, message.id);
    expect((await sentTo(fan.id))[0].status).toBe("queued");
    broken = false;
    await deliverQueued(admin, fan.id);
    expect((await sentTo(fan.id))[0]).toMatchObject({ status: "sent", external_id: "post_1" });
    expect(posted.size).toBe(1);
    expect(calls.filter((c) => c.path === "/v1.0/me/threads")).toHaveLength(1);
    // 失敗原因不能帶著權杖
    expect(JSON.stringify(await sentTo(fan.id))).not.toContain("th-token");
  });

  it("上一個回覆還在送時不能再送一次，免得貼出兩則；送完可以再回", async () => {
    const { fan, message } = await waiting();
    let slow = true;
    const { posted } = fakeThreads((call) => (call.method === "GET" && slow ? { json: { status: "IN_PROGRESS" } } : undefined));
    expect(await reply(fan.id, message.id)).toMatchObject({ ok: true });
    expect(await reply(fan.id, message.id)).toMatchObject({ error: t.threads.busy });
    slow = false;
    await deliverQueued(admin, fan.id);
    expect(posted.size).toBe(1);
    expect(await reply(fan.id, message.id, "補充一下")).toMatchObject({ ok: true });
    expect(posted.size).toBe(2);
  });

  it("可以附的活動只有粉絲現在打得開的", async () => {
    const [open] = await Promise.all([newPage(b.workspaceId, { title: "開著" }), newPage(b.workspaceId, { status: "paused" }), newPage(b.workspaceId, { ends_at: new Date(Date.now() - 60_000).toISOString() })]);
    expect(await openPages(b.client, b.workspaceId)).toEqual([{ title: "開著", slug: open.slug }]);
  });

  it("Threads 不接受時說明原因；授權失效時標記帳號要重新連結；用到的連線不超過預算", async () => {
    const first = await waiting();
    fakeThreads((call) => (call.method === "GET" ? { json: { status: "ERROR", error_message: "UNKNOWN" } } : undefined));
    expect((await reply(first.fan.id, first.message.id)).error).toBeTruthy();
    expect((await sentTo(first.fan.id))[0]).toMatchObject({ status: "failed", error: "Threads 沒有接受這則回覆：UNKNOWN" });

    const second = await waiting();
    fakeThreads(() => ({ status: 401, json: {} }));
    await reply(second.fan.id, second.message.id);
    expect((await admin.from("channels").select("status").eq("id", second.ch.id).single()).data!.status).toBe("error");

    const third = await waiting();
    fakeThreads((call) => (call.method === "GET" ? { json: { status: "IN_PROGRESS" } } : undefined));
    const { data } = await admin.rpc("send_public_reply", { p_workspace: a.workspaceId, p_contact: third.fan.id, p_message: third.message.id, p_body: "好" });
    expect(data).toBe("sent");
    await withSubrequests(async () => {
      await deliverQueued(admin, third.fan.id);
      // 第一次先查粉絲、最後再認領一次
      expect(subrequestsUsed()).toBeLessThanOrEqual(13);
    });
    expect((await sentTo(third.fan.id))[0]).toMatchObject({ status: "queued", error: "Threads 還在處理這則回覆，稍後會再試" });
  });

  it("回舊的那則時，還有新的沒回就繼續排著；不能回別人的、別家的", async () => {
    const { ch, fan, message } = await waiting({ mode: "simulated" });
    await ingestAndProcess(admin, parseThreadsWebhook(event(ch.external_id, { text: "還有貨嗎" })));
    const newest = (await fanOf(ch.id))!.messages.find((m) => m.body === "還有貨嗎")!;
    const stillWaiting = async () => (await admin.from("contacts").select("waiting_since").eq("id", fan.id).single()).data!.waiting_since !== null;
    expect(await reply(fan.id, message.id)).toMatchObject({ ok: true });
    expect(await stillWaiting()).toBe(true);
    expect(await reply(fan.id, newest.id)).toMatchObject({ ok: true });
    expect(await stillWaiting()).toBe(false);

    const other = await waiting({ mode: "simulated" });
    expect(await reply(fan.id, other.message.id)).toMatchObject({ error: t.threads.stale });
    mocks.ctx = b.ctx;
    expect((await reply(fan.id, message.id)).error).toBeTruthy();
    expect((await admin.rpc("send_public_reply", { p_workspace: b.workspaceId, p_contact: fan.id, p_message: message.id, p_body: "x" })).data).toBe("missing");
    expect((await b.client.rpc("send_public_reply" as never, {} as never)).error).toBeTruthy();
  });
});

describe("連結帳號", () => {
  const app: Answer = (call) =>
    call.path === "/oauth/access_token" ? { json: { access_token: "short", user_id: 1 } }
    : call.path === "/access_token" ? { json: { access_token: "long", expires_in: 5_184_000 } }
    : call.path === "/v1.0/me" ? { json: { id: "9007199254740993", username: "Little.An", name: "小安" } }
    : undefined;

  it("只要會用到的權限；換成 60 天的權杖；換不到就不連", async () => {
    expect(metaConfigured("threads")).toBe(true);
    const url = new URL(buildLoginUrl("threads", "s"));
    expect(url.origin + url.pathname).toBe("https://threads.com/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({ client_id: "th-app", redirect_uri: "https://liaoshu.test/api/meta/callback", response_type: "code", state: "s", scope: "threads_basic,threads_read_replies,threads_manage_replies,threads_content_publish" });
    fakeThreads(app);
    expect(await connectAccounts(admin, { id: b.workspaceId, channels: 1 }, "threads", "code")).toMatchObject({ connected: 1 });
    const { data } = await admin.from("channels").select("*, channel_secrets (*), channel_grants (fb_user_id)").eq("workspace_id", b.workspaceId).eq("platform", "threads").single();
    expect(data).toMatchObject({ external_id: "9007199254740993", username: "little.an", status: "connected", channel_grants: [{ fb_user_id: "9007199254740993" }] });
    expect(decryptSecret([data!.channel_secrets].flat()[0]!.access_token_enc)).toBe("long");
    fakeThreads((call) => (call.path === "/access_token" ? { status: 400, json: { error_message: "x" } } : app(call)));
    expect(await connectAccounts(admin, { id: b.workspaceId, channels: 1 }, "threads", "code")).toEqual({ result: "token-failed" });
  });

  it("一個帳號的權杖壞掉，後面的帳號照樣換新", async () => {
    const [bad, good] = [await channel(), await channel()];
    const due = (days: number) => ({ token_expires_at: new Date(Date.now() + 20 * 86_400_000).toISOString(), updated_at: new Date(Date.now() - days * 86_400_000).toISOString() });
    await admin.from("channel_secrets").update({ ...due(900), access_token_enc: "壞掉的內容" }).eq("channel_id", bad.id);
    await admin.from("channel_secrets").update(due(899)).eq("channel_id", good.id);
    fakeThreads((call) => (call.path === "/refresh_access_token" ? { json: { access_token: "newer", expires_in: 5_184_000 } } : undefined));
    await refreshThreadsTokens(admin);
    expect(decryptSecret((await admin.from("channel_secrets").select("access_token_enc").eq("channel_id", good.id).single()).data!.access_token_enc)).toBe("newer");
  });

  it("只設定 Threads 密鑰時，也能處理 Meta 的資料刪除要求", async () => {
    vi.stubEnv("META_APP_SECRET", "");
    const payload = Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", user_id: id(), issued_at: Math.floor(Date.now() / 1000) })).toString("base64url");
    const ask = (secret: string) => {
      const form = new FormData();
      form.set("signed_request", `${createHmac("sha256", secret).update(payload).digest("base64url")}.${payload}`);
      return deletion(new Request("https://liaoshu.test/api/meta/data-deletion", { method: "POST", body: form }));
    };
    expect((await ask("th-secret")).status).toBe(200);
    expect((await ask("")).status).toBe(400);
  });

  it("權杖剩不到 30 天自動換新；換不到隔天再試，不影響現在的", async () => {
    const ch = await channel();
    const secret = async () => (await admin.from("channel_secrets").select("*").eq("channel_id", ch.id).single()).data!;
    const old = { token_expires_at: new Date(Date.now() + 20 * 86_400_000).toISOString(), updated_at: new Date(Date.now() - 2 * 86_400_000).toISOString() };
    await admin.from("channel_secrets").update(old).eq("channel_id", ch.id);
    const down = fakeThreads(() => ({ status: 400, json: { error_message: "no" } }));
    await refreshThreadsTokens(admin);
    await refreshThreadsTokens(admin);
    expect(down.calls).toHaveLength(1);
    expect(decryptSecret((await secret()).access_token_enc)).toBe("th-token");
    await admin.from("channel_secrets").update(old).eq("channel_id", ch.id);
    fakeThreads((call) => (call.path === "/refresh_access_token" ? { json: { access_token: "fresh", expires_in: 5_184_000 } } : undefined));
    expect(await refreshThreadsTokens(admin)).toBe(1);
    expect(decryptSecret((await secret()).access_token_enc)).toBe("fresh");
    expect(Date.parse((await secret()).token_expires_at!)).toBeGreaterThan(Date.now() + 50 * 86_400_000);
  });
});

it("模擬帳號：扮演粉絲回覆貼文，走同一套流程", async () => {
  const ch = await channel({ mode: "simulated" });
  const [outcome] = await ingestAndProcess(admin, parseSimulated(ch, simulateComment(ch, { id: "sim_user_amy" }, { postId: "post-1", text: "想買" })));
  expect(outcome).toMatchObject({ status: "processed" });
  expect((await fanOf(ch.id, "sim_user_amy"))!.waiting_reason).toBe("message");
});
