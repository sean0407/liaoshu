import { createHmac, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as cron } from "@/app/api/cron/process/route";
import { GET as health } from "@/app/api/health/route";
import { POST as webhook } from "@/app/api/webhooks/meta/route";
import { encryptSecret } from "@/lib/crypto";
import { FLOW_TEMPLATES } from "@/lib/flow/templates";
import { subrequestsUsed, withSubrequests } from "@/lib/subrequests";
import { admin, removeTenant, sql, tenant, type Tenant } from "./helpers/db";
import worker from "./helpers/scheduled";

// Cloudflare 免費版每次執行最多 50 次對外連線：排程與 Webhook 要自己分段，做到一半不能中斷，剩下的要接著做完。

const later = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), env: null as unknown }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {}, after: (run: () => Promise<unknown>) => void (later.run = run) }));
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    if (!later.env) throw new Error("不在 Workers 上");
    return { env: later.env };
  },
}));

const LIMIT = 50;
let a: Tenant;
/** 送到 Meta 的內容 */
let sent: Record<string, unknown>[] = [];
let used = 0;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  a = await tenant();
});
afterAll(() => removeTenant(a));
beforeEach(() => {
  sent = [];
  used = 0;
  later.env = null;
  vi.stubEnv("CRON_SECRET", "cron-test");
  vi.stubEnv("APP_URL", "https://liaoshu.test");
  vi.stubEnv("META_APP_SECRET", "meta-test");
  vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
    used += 1;
    if (!String(url).startsWith("https://graph.")) return realFetch(url, init);
    if (init?.body) sent.push(JSON.parse(String(init.body)));
    return Response.json({ message_id: `m_${randomUUID()}`, id: `c_${randomUUID()}` });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function realChannel() {
  const { data } = await admin
    .from("channels")
    .insert({ workspace_id: a.workspaceId, platform: "instagram", mode: "live", external_id: `ig_${randomUUID()}`, name: "正式帳號" })
    .select("id, external_id")
    .single();
  await admin.from("channel_secrets").insert({ channel_id: data!.id, access_token_enc: encryptSecret("token") });
  return data!;
}

const call = (part: string) => cron(new Request(`https://liaoshu.test/api/cron/process?part=${part}`, { headers: { authorization: "Bearer cron-test" } }));
/** 像 Workers 一樣：每次呼叫自己都是新的執行，各自計算對外連線次數 */
const self = (seen: string[] = []) => ({
  fetch: async (request: Request) => {
    seen.push(new URL(request.url).search);
    const before = used;
    const response = await cron(request);
    expect(used - before).toBeLessThanOrEqual(LIMIT);
    return response;
  },
});

async function comments(channel: { external_id: string }, count: number) {
  const body = JSON.stringify({
    object: "instagram",
    entry: [
      {
        id: channel.external_id,
        time: Date.now(),
        changes: Array.from({ length: count }, (_, i) => ({
          field: "comments",
          value: { id: `c_${randomUUID()}`, text: "+1", from: { id: `u${i}_${randomUUID()}`, username: `fan${i}` }, media: { id: "post1" } },
        })),
      },
    ],
  });
  const signature = `sha256=${createHmac("sha256", "meta-test").update(body).digest("hex")}`;
  const response = await webhook(new Request("https://liaoshu.test/api/webhooks/meta", { method: "POST", body, headers: { "x-hub-signature-256": signature } }));
  expect(response.status).toBe(200);
}

describe("對外連線次數", () => {
  it("一次來 12 則留言：每次執行都不超過上限，而且當下就全部回完", async () => {
    const channel = await realChannel();
    const flow = FLOW_TEMPLATES.find((template) => template.id === "follow-gate")!;
    const { data: saved } = await admin.from("flows").insert({ workspace_id: a.workspaceId, name: "流程", definition: flow.definition }).select("id").single();
    const { data: campaign } = await admin
      .from("campaigns")
      .insert({ workspace_id: a.workspaceId, channel_id: channel.id, name: "領取", keywords: ["+1"], public_replies: ["已私訊你"], flow_id: saved!.id })
      .select("id")
      .single();
    await admin.from("campaigns").update({ status: "active" }).eq("id", campaign!.id);

    const seen: string[] = [];
    await comments(channel, 12);
    used = 0;
    let first = 0;
    const counting = self(seen);
    later.env = {
      WORKER_SELF_REFERENCE: {
        fetch: (request: Request) => {
          first ||= used;
          return counting.fetch(request);
        },
      },
    };
    await later.run!();
    expect(first).toBeGreaterThan(0);
    // 叫起新的執行也算這一次的對外連線
    expect(first + seen.length).toBeLessThanOrEqual(LIMIT);
    expect(seen.length).toBeGreaterThan(1);
    // 每則留言一個公開回覆、一則私訊
    expect(sent).toHaveLength(24);
    const { data: left } = await admin.from("messages").select("status").eq("channel_id", channel.id).eq("direction", "out").neq("status", "sent");
    expect(left).toHaveLength(0);
  });

  it("排程補送：分段做完，暫時失敗的不會在同一次排程裡連續重試", async () => {
    const channel = await realChannel();
    const { data: contacts } = await admin
      .from("contacts")
      .insert(Array.from({ length: 15 }, (_, i) => ({ workspace_id: a.workspaceId, channel_id: channel.id, external_user_id: `q${i}_${randomUUID()}`, last_inbound_at: new Date().toISOString() })))
      .select("id");
    const created_at = new Date(Date.now() - 60_000).toISOString();
    const { error } = await admin.from("messages").insert(contacts!.map((contact) => ({ workspace_id: a.workspaceId, channel_id: channel.id, contact_id: contact.id, direction: "out" as const, kind: "dm", source: "flow", body: "補送", status: "queued" as const, created_at })));
    expect(error).toBeNull();
    const fake = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (String(url).startsWith("https://graph.")) {
        used += 1;
        return Response.json({ error: { message: "busy", code: 4 } }, { status: 400 });
      }
      return fake(url, init);
    });
    const seen: string[] = [];
    await worker.scheduled(null, { APP_URL: "https://liaoshu.test", CRON_SECRET: "cron-test", WORKER_SELF_REFERENCE: self(seen) });
    expect(seen.filter((part) => part.includes("messages")).length).toBeGreaterThan(1);
    const { data: rows } = await admin.from("messages").select("status, attempts").eq("channel_id", channel.id);
    expect(rows!.map((row) => [row.status, row.attempts])).toEqual(rows!.map(() => ["queued", 1]));
  });

  it("電子報暫停通知：平台管理員很多時分幾次寄，不會超過一次執行的連線上限", async () => {
    const shops = await Promise.all([tenant("暫停甲"), tenant("暫停乙"), tenant("暫停丙")]);
    // 50 位：光寄一則就超過上限，要限制人數才寄得出去
    const bosses = await sql((db) =>
      db.query<{ id: string }>("insert into accounts.users (email, verified_at) select 'boss-' || gen_random_uuid() || '@example.test', now() from generate_series(1, 50 - (select count(*)::int from public.platform_admins)) returning id"),
    );
    const ids = bosses.rows.map((row) => row.id);
    await sql((db) => db.query("insert into public.platform_admins (user_id) select unnest($1::uuid[])", [ids]));
    const workspaces = shops.map((shop) => shop.workspaceId);
    await admin.from("email_pauses").insert(workspaces.map((workspace_id) => ({ workspace_id, reason: "bounced" as const, paused_at: new Date(Date.now() + 60_000).toISOString() })));
    try {
      for (let i = 0; i < 6; i += 1) {
        const before = used;
        await call("broadcasts");
        expect(used - before).toBeLessThanOrEqual(LIMIT);
      }
      const { data } = await admin.from("email_pauses").select("notified_at").in("workspace_id", workspaces);
      expect(data!.filter((row) => row.notified_at)).toHaveLength(3);
    } finally {
      await sql((db) => db.query("delete from accounts.users where id = any($1::uuid[])", [ids]));
      for (const shop of shops) await removeTenant(shop);
    }
  });

  it("計數和實際連線次數一致", async () => {
    await withSubrequests(async () => {
      used = 0;
      await admin.from("channels").select("id").limit(1);
      await admin.from("workspaces").select("id").limit(1);
      expect(subrequestsUsed()).toBe(used);
    });
  });
});

describe("排程入口", () => {
  it("不認得的部分會拒絕；設定還沒填時不執行也不算失敗", async () => {
    for (const part of ["nope", "constructor"]) expect((await call(part)).status).toBe(400);
    expect((await call("cleanup")).status).toBe(200);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await worker.scheduled(null, { WORKER_SELF_REFERENCE: { fetch: () => Promise.reject(new Error("不該呼叫")) } });
    const failing = { fetch: async () => new Response("壞了", { status: 500 }) };
    await expect(worker.scheduled(null, { APP_URL: "https://liaoshu.test", CRON_SECRET: "x", WORKER_SELF_REFERENCE: failing })).rejects.toThrow("cleanup 500");
    // 其中一段壞掉，後面的照做
    const seen: string[] = [];
    const flaky = {
      fetch: async (request: Request) => {
        const part = new URL(request.url).searchParams.get("part")!;
        seen.push(part);
        if (part === "cleanup") return new Response("<html>");
        if (part === "events") throw new Error("斷線");
        return Response.json({ more: false });
      },
    };
    await expect(worker.scheduled(null, { APP_URL: "https://liaoshu.test", CRON_SECRET: "x", WORKER_SELF_REFERENCE: flaky })).rejects.toThrow(/cleanup .*events 斷線/);
    expect(seen).toEqual(["cleanup", "events", "messages", "broadcasts"]);
  });
});

describe("健康檢查", () => {
  it("缺設定時回 503，不說缺什麼；正常的結果會記住，不會一直叫醒資料庫", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CRON_SECRET", "");
    vi.stubEnv("SMTP_URL", "smtp://127.0.0.1:1");
    vi.stubEnv("MAIL_FROM", "hello@liaoshu.test");
    const bad = await health();
    expect(bad.status).toBe(503);
    expect(await bad.text()).not.toContain("CRON_SECRET");
    expect(error.mock.calls.flat().join()).toContain("CRON_SECRET");
    vi.stubEnv("CRON_SECRET", "cron-test");
    expect((await health()).status).toBe(200);
    used = 0;
    expect((await health()).status).toBe(200);
    expect(used).toBe(0);
  });
});
