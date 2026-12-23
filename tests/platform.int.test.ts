import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { renameWorkspaceAction } from "@/app/actions/auth";
import { noteUse } from "@/lib/auth";
import { monthKey, monthStartIso } from "@/lib/plans";
import { admin, join, newPage, removeTenant, sql, tenant, type Tenant } from "./helpers/db";

// 平台管理的數字（AC26）與「開始的四步」，用假資料核對。

const mocks = vi.hoisted(() => ({ ctx: null as unknown, later: null as null | (() => Promise<unknown>) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void (mocks.later = run) }));
vi.mock("@/lib/auth", async (original) => ({ ...(await original<typeof import("@/lib/auth")>()), requireContext: async () => mocks.ctx, requireUser: async () => null }));

let a: Tenant;
let b: Tenant;
beforeAll(async () => {
  [a, b] = [await tenant(`平台甲${randomUUID().slice(0, 8)}`, "free"), await tenant("平台乙", "free")];
});
afterAll(async () => {
  await removeTenant(a);
  await removeTenant(b);
});

const since = monthStartIso();
const list = async (q: string) => (await admin.rpc("platform_workspaces", { p_since: since, p_query: q, p_limit: 30, p_offset: 0 })).data!;
const steps = async (who: Tenant) => (await admin.rpc("setup_steps", { p_workspace: who.workspaceId }).single()).data;

describe("AC26：客戶總覽", () => {
  it("新客戶都是 0；進度跟著做到的步驟增加，模擬帳號和草稿不算", async () => {
    expect((await list(a.email))[0]).toMatchObject({ id: a.workspaceId, plan: "free", owners: [a.email], activity: false, fan: false, channel: false, auto_reply: false, fans: 0, new_fans: 0, open_pages: 0, entries: 0, triggers: 0, emails: 0, ai_replies: 0, ai_microusd: 0, total: 1 });
    const channel = (mode: string) => admin.from("channels").insert({ workspace_id: a.workspaceId, platform: "instagram", mode, status: "connected", external_id: randomUUID(), name: "帳號" }).select("id").single();
    await channel("simulated");
    await admin.from("activity_pages").insert({ workspace_id: a.workspaceId, slug: randomUUID().slice(0, 8), title: "草稿", content: {} });
    expect(await steps(a)).toEqual({ activity: false, fan: false, channel: false, auto_reply: false });
    await channel("live");
    await newPage(a.workspaceId);
    expect(await steps(a)).toEqual({ activity: true, fan: false, channel: true, auto_reply: false });
  });

  it("粉絲、用量、電子報與 AI 費用都對得上，不會算到別家或上個月的", async () => {
    const page = await newPage(a.workspaceId);
    const [first, second] = [await join(page), await join(page)];
    await join(await newPage(b.workspaceId));
    // 一位上個月就來了，一位退出聯絡
    await admin.from("people").update({ first_reachable_at: new Date(Date.parse(since) - 1000).toISOString() }).eq("id", first);
    const third = await join(page);
    await admin.from("contact_points").update({ opted_out_at: new Date().toISOString() }).eq("person_id", third);
    expect(second).not.toBe(first);

    const log = (workspace: string, cost: number, at: string) => ({ workspace_id: workspace, simulated: false, feature: "reply", model: "claude-haiku-5-5", outcome: "reply", input_tokens: 1, output_tokens: 1, cost_microusd: cost, created_at: at });
    const { error } = await admin.from("ai_usage_log").insert([log(a.workspaceId, 1200, new Date().toISOString()), log(a.workspaceId, 300, since), log(a.workspaceId, 9999, new Date(Date.parse(since) - 1000).toISOString()), log(b.workspaceId, 7777, since)]);
    expect(error).toBeNull();
    await sql((db) => db.query("insert into public.usage_counters (workspace_id, month, kind, count) values ($1, $2, 'trigger_live', 12), ($1, $2, 'ai_live', 5), ($1, ($2::date - interval '1 month')::date, 'ai_live', 40)", [a.workspaceId, monthKey()]));

    const [row] = await list(a.email);
    expect(row).toMatchObject({ fans: 2, new_fans: 1, open_pages: 2, entries: 3, triggers: 12, ai_replies: 5, ai_microusd: 1500 });
    // 和客戶自己總覽看到的粉絲數相同
    const { data: own } = await a.client.rpc("fan_summary", { p_workspace: a.workspaceId, p_since: since });
    expect(own).toMatchObject({ total: row.fans, fresh: row.new_fans });
  });

  it("可以用名稱或信箱找；萬用字元當成一般文字；一頁一頁拿", async () => {
    const name = (await list(a.email))[0].name;
    expect((await list(name.toUpperCase())).map((w) => w.id)).toEqual([a.workspaceId]);
    expect(await list("%")).toEqual([]);
    const page = async (offset: number) => (await admin.rpc("platform_workspaces", { p_since: since, p_query: "", p_limit: 1, p_offset: offset })).data!;
    const [one, two] = [await page(0), await page(1)];
    expect(one[0].total).toBeGreaterThanOrEqual(2);
    expect(one[0].id).not.toBe(two[0].id);
  });

  it("最近使用是打開後台的時間：一小時最多記一次；登出、平台停用活動都不影響", async () => {
    const who = await tenant("最近使用", "free");
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
    await admin.from("workspaces").update({ last_used_at: old }).eq("id", who.workspaceId);
    const used = async () => (await list(who.email))[0].last_used;
    const active = async () => (await admin.rpc("platform_summary", { p_since: since }).single()).data!.active_week;
    const before = await active();

    // 平台停用活動不是客戶在用
    const page = await newPage(who.workspaceId);
    await admin.rpc("set_page_blocked", { p_page: page.id, p_blocked: true });
    expect(Date.parse(await used())).toBe(Date.parse(old));

    noteUse({ id: who.workspaceId, last_used_at: old });
    await mocks.later!();
    const now = await used();
    expect(Date.now() - Date.parse(now)).toBeLessThan(60_000);
    // 其他測試也會同時增加，只確認有算到
    expect(await active()).toBeGreaterThan(before);

    mocks.later = null;
    noteUse({ id: who.workspaceId, last_used_at: now });
    expect(mocks.later).toBeNull();
    // 登出會刪掉登入紀錄，時間要留著
    await sql((db) => db.query("delete from accounts.sessions where user_id = $1", [who.userId]));
    expect(await used()).toBe(now);
    await removeTenant(who);
  });

  it("留言自動回覆要在真實帳號上啟用才算完成", async () => {
    const who = await tenant("第四步", "free");
    const campaign = async (mode: string) => {
      const { data } = await admin.from("channels").insert({ workspace_id: who.workspaceId, platform: "instagram", mode, status: "connected", external_id: randomUUID(), name: "帳號" }).select("id").single();
      const { error } = await admin.from("campaigns").insert({ workspace_id: who.workspaceId, channel_id: data!.id, name: "送禮", status: "active" });
      expect(error).toBeNull();
    };
    await campaign("simulated");
    expect(await steps(who)).toMatchObject({ channel: false, auto_reply: false });
    await campaign("live");
    expect(await steps(who)).toMatchObject({ channel: true, auto_reply: true });
    await removeTenant(who);
  });

  it("跨月才做完的 AI 呼叫算在開始的那個月，和平台總額一致", async () => {
    const who = await tenant("跨月", "free");
    const cost = async (from: string) => (await admin.rpc("platform_workspaces", { p_since: from, p_query: who.email, p_limit: 1, p_offset: 0 })).data![0].ai_microusd;
    const month = new Date(Date.parse(since) - 86_400_000).toISOString().slice(0, 7) + "-01";
    const log = { workspace_id: who.workspaceId, channel_id: null, simulated: false, feature: "reply", model: "m", input_tokens: 1, output_tokens: 1, cache_write_tokens: 0, cache_read_tokens: 0, outcome: "reply" };
    expect((await admin.rpc("finish_ai_call", { p_month: month, p_reserved: 0, p_actual: 700, p_warn: 1e12, p_log: log })).error).toBeNull();
    expect(await cost(since)).toBe(0);
    expect(await cost(new Date(Date.parse(since) - 3_600_000).toISOString())).toBe(700);
    await removeTenant(who);
  });

  it("客戶自己查不到平台總覽，也查不到別家的進度", async () => {
    expect((await a.client.rpc("platform_workspaces", { p_since: since, p_query: "", p_limit: 30, p_offset: 0 })).error).not.toBeNull();
    expect((await a.client.rpc("platform_summary", { p_since: since })).error).not.toBeNull();
    expect((await b.client.rpc("setup_steps", { p_workspace: a.workspaceId }).single()).data).toEqual({ activity: false, fan: false, channel: false, auto_reply: false });
  });
});

it("改名字：馬上生效，空白不行，改不到別家的", async () => {
  mocks.ctx = b.ctx;
  const rename = (name: string) => {
    const form = new FormData();
    form.set("name", name);
    return renameWorkspaceAction({}, form);
  };
  expect(await rename("  新名字 ")).toMatchObject({ ok: true });
  expect((await admin.from("workspaces").select("name").eq("id", b.workspaceId).single()).data!.name).toBe("新名字");
  expect((await rename("  ")).error).toBeTruthy();
  mocks.ctx = { ...(b.ctx as object), workspace: { id: a.workspaceId } };
  expect((await rename("被改掉")).error).toBeTruthy();
});

describe("AC56：從註冊到第一位粉絲", () => {
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" });
  const funnel = async (source: string, since = today) =>
    (await admin.rpc("platform_funnel", { p_since: since })).data!.find((row) => row.source === source) ?? { source, signups: 0, verified: 0, activity: 0, live: 0, fan: 0 };
  const signUp = (email: string, source?: string) => admin.rpc("account_sign_up", { p_email: email, p_password: "x", p_browser: "b", p_token: randomUUID(), p_source: source });

  it("每一步的人數跟著做到的步驟增加，來源各自計算；重複註冊只算一次，沒驗證的帳號清掉後註冊數還在", async () => {
    // 用測試專用的來源名稱，不受同時在跑的其他測試影響
    const source = `t${randomUUID().replace(/[^a-f]/g, "")}xy`.slice(0, 20);
    const emails = [1, 2, 3].map(() => `funnel-${randomUUID().slice(0, 12)}@test.local`);
    for (const email of [...emails, emails[0]]) expect((await signUp(email, source)).error).toBeNull();
    expect(await funnel(source)).toEqual({ source, signups: 3, verified: 0, activity: 0, live: 0, fan: 0 });

    // 其中一位（用另一個測試帳號代替）走完全程
    const who = await tenant("漏斗", "free");
    await sql((db) => db.query("update accounts.users set source = $1 where id = $2", [source, who.userId]));
    expect(await funnel(source)).toMatchObject({ verified: 1, activity: 0 });
    await admin.from("activity_pages").insert({ workspace_id: who.workspaceId, slug: randomUUID().slice(0, 8), title: "草稿", content: {} });
    expect(await funnel(source)).toMatchObject({ activity: 1, live: 0 });
    const page = await newPage(who.workspaceId);
    expect(await funnel(source)).toMatchObject({ activity: 1, live: 1, fan: 0 });
    await join(page);
    await join(page);
    expect(await funnel(source)).toMatchObject({ signups: 3, verified: 1, activity: 1, live: 1, fan: 1 });

    await sql((db) => db.query("delete from accounts.users where email = any($1)", [emails]));
    expect(await funnel(source)).toMatchObject({ signups: 3 });
    // 期間以外的不算
    const tomorrow = new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10);
    expect(await funnel(source, tomorrow)).toMatchObject({ signups: 0, verified: 0 });
    await sql((db) => db.query("delete from accounts.signups where source = $1", [source]));
    await removeTenant(who);
  });

  it("來源只能是短的分類，不能塞別的內容；一般使用者讀不到", async () => {
    const email = `funnel-${randomUUID().slice(0, 12)}@test.local`;
    expect((await signUp(email, "https://example.com/?email=a@b.c")).error).not.toBeNull();
    expect((await a.client.rpc("platform_funnel", { p_since: today })).error).not.toBeNull();
    // 上線交替時，舊版程式沒有帶來源也能註冊
    expect((await signUp(email)).data).toBe("sent");
    await sql((db) => db.query("delete from accounts.users where email = $1", [email]));
  });
});
