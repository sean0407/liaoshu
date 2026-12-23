import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/launch/route";
import { launchState } from "@/lib/launch";
import { alreadyOpen, domainOf, inspect, OPTIONAL, REQUIRED } from "../scripts/launch-check.mjs";
import { admin, createUser, removeUser, sql } from "./helpers/db";

// AC62：一個指令列出正式公開前還缺什麼；有缺時不能開放收錄。

const analytics = vi.hoisted(() => ({ ready: true, cron: "ok", monitor: true, broken: false }));
vi.mock("@/lib/analytics", async (original) => ({
  ...(await original<typeof import("@/lib/analytics")>()),
  analyticsReady: () => analytics.ready,
  siteStatus: async () => {
    if (analytics.broken) throw new Error("讀不到");
    return { cron: analytics.cron, errors: "ok" };
  },
  monitorSeen: async () => analytics.monitor,
}));

afterEach(() => {
  vi.unstubAllEnvs();
  Object.assign(analytics, { ready: true, cron: "ok", monitor: true, broken: false });
});

const all = Object.fromEntries(Object.keys(REQUIRED).map((name) => [name, true]));
const features = Object.fromEntries(Object.keys(OPTIONAL).map((name) => [name, true]));
const ROBOTS = "User-Agent: *\nAllow: /\n\nUser-Agent: OAI-SearchBot\nAllow: /";

type Site = { state?: object; version?: string; robots?: string; home?: number };
const site = ({ state = { open: false, required: all, optional: features }, version = "abc", robots = ROBOTS, home = 200 }: Site = {}) => (async (url: string | URL) => {
  const { pathname, hostname } = new URL(String(url));
  if (pathname === "/api/launch") return Response.json(state);
  if (pathname === "/api/health") return Response.json({ ok: true, version: hostname === "official.example" ? version : "abc" });
  if (pathname === "/robots.txt") return new Response(robots);
  return new Response("聊熟", { status: home });
}) as unknown as typeof fetch;
const look = (options: Site = {}, officialUrl: string | undefined = "https://official.example") => inspect({ appUrl: "https://app.workers.dev", officialUrl, secret: "s", fetch: site(options) });

describe("從外面檢查", () => {
  it("全部做到時沒有缺項；少一項、網站沒回報那一項都算缺", async () => {
    expect(await look()).toEqual({ open: false, missing: [], off: [] });
    expect((await look({ state: { open: false, required: { ...all, backup: false, legal: undefined }, optional: { ...features, ai: false } } }))).toEqual({ open: false, missing: ["legal", "backup"], off: ["ai"] });
  });

  it("沒有正式網域、網域接到別的網站、Cloudflare 改寫了規則或擋下 AI 搜尋，都算缺", async () => {
    expect((await look({}, "")).missing).toEqual(["domain", "robots"]);
    expect((await look({}, "https://liaoshu.someone.workers.dev")).missing).toEqual(["domain", "robots"]);
    expect((await look({ version: "別的網站" })).missing).toEqual(["domain"]);
    expect((await look({ robots: `# BEGIN Cloudflare Managed content\n${ROBOTS}` })).missing).toEqual(["robots"]);
    expect((await look({ home: 403 })).missing).toEqual(["robots"]);
    expect(domainOf("http://official.example")).toBeNull();
    expect(domainOf("https://official.example/x")).toBe("https://official.example");
  });

  it("密鑰不對時說明原因，不會當成沒有缺", async () => {
    await expect(inspect({ appUrl: "https://a.test", officialUrl: "", secret: "x", fetch: (async () => new Response("", { status: 401 })) as unknown as typeof fetch })).rejects.toThrow("401");
  });
});

it("網站壞掉、檢查不了時，看首頁有沒有「不收錄」判斷是不是已經公開；看不出來就不放行", async () => {
  const home = (html: string, status = 200) => alreadyOpen("https://official.example", (async () => new Response(html, { status })) as unknown as typeof fetch);
  expect(await home("<h1>聊熟</h1>")).toBe(true);
  expect(await home('<meta name="robots" content="noindex, nofollow"/><h1>聊熟</h1>')).toBe(false);
  expect(await home("<h1>聊熟</h1>", 500)).toBe(false);
  expect(await home("別家的錯誤頁")).toBe(false);
  expect(await alreadyOpen("https://official.example", (async () => Promise.reject(new Error("連不上"))) as unknown as typeof fetch)).toBe(false);
  expect(await alreadyOpen("", fetch)).toBe(false);
});

describe("指令", () => {
  let server: Server;
  afterEach(() => new Promise((resolve) => server.close(resolve)));
  async function run(state: object, args: string[] = []) {
    server = createServer((_request, response) => response.end(JSON.stringify(state)));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const env = { PATH: process.env.PATH, APP_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, MONITOR_SECRET: "s", OFFICIAL_URL: "" } as unknown as NodeJS.ProcessEnv;
    return new Promise<{ code: number; out: string }>((resolve) => execFile("node", ["scripts/launch-check.mjs", ...args], { env }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code) : 0, out: stdout + stderr })));
  }

  it("有缺時列出是哪幾項、怎麼補，並回報失敗", async () => {
    const { code, out } = await run({ open: false, required: { ...all, backup: false }, optional: {} });
    expect(code).toBe(1);
    expect(out).toContain("✗ 26 小時內有成功的備份");
    expect(out).toContain("✓ 寄得出驗證信");
    expect(out).toContain("還缺 3 項，現在不能開放搜尋收錄");
  });

  it("部署流程裡只說缺幾項並停下來，不公開是哪幾項", async () => {
    const { code, out } = await run({ open: false, required: { ...all, twoStep: false }, optional: {} }, ["--gate"]);
    expect(code).toBe(1);
    expect(out).toContain("還有 3 項沒做到，不能開放搜尋收錄");
    expect(out).not.toMatch(/兩步驟|網域|備份/);
  });

  it("已經公開之後，少一項不擋部署", async () => {
    expect((await run({ open: true, required: { ...all, backup: false }, optional: {} }, ["--gate"])).code).toBe(0);
  });
});

describe("網站自己看得出來的項目", () => {
  it("要帶密鑰；項目和指令的清單一致", async () => {
    vi.stubEnv("MONITOR_SECRET", "launch");
    const ask = (token: string) => GET(new Request("https://a.test/api/launch", { headers: { Authorization: `Bearer ${token}` } }));
    expect((await ask("wrong")).status).toBe(401);
    const state = await (await ask("launch")).json();
    expect([...Object.keys(state.required), "domain", "robots"].sort()).toEqual(Object.keys(REQUIRED).sort());
    expect(Object.keys(state.optional).sort()).toEqual(Object.keys(OPTIONAL).sort());
    expect(state.open).toBe(false);
  });

  it("排程、監控、備份：照實際紀錄判斷，讀不到也算沒做到", async () => {
    const at = async (hours: number | null) => {
      await sql((db) => db.query(hours === null ? "delete from ops.heartbeats where name = 'backup'" : "insert into ops.heartbeats values ('backup', now() - make_interval(hours => $1)) on conflict (name) do update set at = excluded.at", hours === null ? [] : [hours]));
      return (await launchState(admin)).required;
    };
    expect(await at(1)).toMatchObject({ backup: true, cron: true, monitor: true });
    expect((await at(27)).backup).toBe(false);
    expect((await at(null)).backup).toBe(false);
    Object.assign(analytics, { cron: "late", monitor: false });
    expect((await launchState(admin)).required).toMatchObject({ cron: false, monitor: false });
    Object.assign(analytics, { broken: true, ready: true });
    expect((await launchState(admin)).required.cron).toBe(false);
    analytics.ready = false;
    expect((await launchState(admin)).required).toMatchObject({ cron: false, monitor: false });
  });

  it("只要有一位平台管理員沒開啟兩步驟驗證就算缺", async () => {
    const facts = (backup: string | null, admins: number, secured: number) => ({ rpc: () => ({ single: async () => ({ data: { backup_at: backup, admins, admins_two_step: secured }, error: null }) }) }) as unknown as typeof admin;
    expect((await launchState(facts(null, 0, 0))).required).toMatchObject({ admin: false, twoStep: false });
    expect((await launchState(facts(null, 2, 1))).required).toMatchObject({ admin: true, twoStep: false });
    expect((await launchState(facts(null, 2, 2))).required).toMatchObject({ admin: true, twoStep: true });
    // 資料庫真的數得出來
    const read = async () => (await admin.rpc("launch_facts").single()).data!;
    const before = await read();
    const who = await createUser(`launch-${randomUUID().slice(0, 6)}`);
    await admin.from("platform_admins").insert({ user_id: who.userId });
    await sql((db) => db.query("insert into accounts.second_factors (user_id, secret_enc) values ($1, 'x')", [who.userId]));
    expect(await read()).toMatchObject({ admins: before.admins + 1, admins_two_step: before.admins_two_step });
    await sql((db) => db.query("update accounts.second_factors set enabled_at = now() where user_id = $1", [who.userId]));
    expect(await read()).toMatchObject({ admins_two_step: before.admins_two_step + 1 });
    await removeUser(who.userId);
  });
});
