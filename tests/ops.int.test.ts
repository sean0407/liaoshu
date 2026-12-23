import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/status/route";
import { siteStatus } from "@/lib/analytics";
import { checkOps } from "@/lib/ops";
import { check, report, sync } from "../scripts/monitor.mjs";
import type { Db } from "@/lib/db/client";
import { admin, sql } from "./helpers/db";
import worker, { workerWith } from "./helpers/scheduled";

vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {} }));

// AC58：網站打不開、排程停擺、錯誤變多時通知一次，恢復時也通知；備份與監控自己停掉也會被發現。

const mails = vi.hoisted(() => ({ sent: [] as { subject: string }[], fail: false, to: 1 }));
vi.mock("@/lib/email/admins", () => ({
  mailAdmins: async (_db: unknown, mail: { subject: string }) => {
    if (mails.fail) throw new Error("寄不出去");
    mails.sent.push(mail);
    return mails.to;
  },
}));
const subjects = () => mails.sent.splice(0).map((m) => m.subject);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("GitHub 上的監控", () => {
  const site = (parts: { home?: () => Response; status?: unknown }) => async (url: string | URL | Request) =>
    String(url).endsWith("/api/status") ? Response.json(parts.status ?? { cron: "ok", errors: "ok" }) : (parts.home ?? (() => new Response("<h1>聊熟</h1>")))();
  const look = (fetch: typeof globalThis.fetch) => check("https://site.test", "secret", { fetch, wait: 0 });

  it("三種故障各自看得出來；一次連不上不算", async () => {
    expect(await look(site({}))).toEqual([]);
    expect(await look(site({ home: () => new Response("Bad gateway", { status: 502 }) }))).toEqual(["site"]);
    expect(await look(site({ home: () => new Response("別家的錯誤頁") }))).toEqual(["site"]);
    expect(await look(async () => Promise.reject(new Error("連不上")))).toEqual(["site"]);
    expect(await look(site({ status: { cron: "late", errors: "high" } }))).toEqual(["cron", "errors"]);
    expect(await look(site({ status: { cron: "unknown", errors: "unknown" } }))).toEqual(["status"]);
    let calls = 0;
    expect(await look(site({ home: () => (++calls === 1 ? new Response("", { status: 500 }) : new Response("聊熟")) }))).toEqual([]);
  });

  it("檢查完才回報，帶著密鑰；網站打不開時不回報，沒收下就算失敗", async () => {
    const sent: RequestInit[] = [];
    const answer = (status: number) => async (_url: unknown, init?: RequestInit) => (sent.push(init!), new Response(null, { status }));
    await report("https://site.test", "secret", ["cron"], { fetch: answer(204) });
    await report("https://site.test", "secret", ["site"], { fetch: answer(204) });
    expect(sent).toEqual([expect.objectContaining({ method: "POST", headers: { Authorization: "Bearer secret" } })]);
    await expect(report("https://site.test", "secret", [], { fetch: answer(401) })).rejects.toThrow("401");
  });

  /** 假的 GitHub：記得開過的 issue */
  function github(others: { title: string; user: { login: string } }[] = []) {
    const issues = others.map((issue, i) => ({ number: 900 + i, state: "open", assignees: [] as string[], comments: 0, ...issue }));
    const fetch = async (url: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(url)).pathname.replace("/repos/owner/site", "");
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      const issue = issues.find((item) => path.startsWith(`/issues/${item.number}`));
      if (init?.method === "GET") return Response.json(issues.filter((item) => item.state === "open"));
      if (issue && path.endsWith("/comments")) issue.comments += 1;
      else if (issue) Object.assign(issue, body);
      else issues.push({ number: issues.length + 1, state: "open", comments: 0, user: { login: "github-actions[bot]" }, ...body });
      return Response.json({});
    };
    return { issues, run: (problems: string[]) => sync(problems, { repo: "owner/site", token: "t", fetch }) };
  }

  it("同一件事只通知一次；恢復時留言並關閉；再發生會重新通知", async () => {
    const { issues, run } = github();
    await run(["cron"]);
    await run(["cron"]);
    await run(["cron", "errors"]);
    expect(issues.map((i) => i.title)).toEqual(["[監控] 排程停了", "[監控] 錯誤突然變多"]);
    expect(issues[0].assignees).toEqual(["owner"]);
    await run(["errors"]);
    expect(issues.map((i) => [i.state, i.comments])).toEqual([["closed", 1], ["open", 0]]);
    await run(["cron"]);
    expect(issues.map((i) => i.state)).toEqual(["closed", "closed", "open"]);
  });

  it("關閉失敗時不會每次都留言", async () => {
    const { issues, run } = github();
    await run(["cron"]);
    await expect(sync([], { repo: "owner/site", token: "t", fetch: async (_url, init) => (init?.method === "PATCH" ? new Response("", { status: 502 }) : init?.method === "GET" ? Response.json(issues) : (issues[0].comments += 1, Response.json({}))) })).rejects.toThrow("502");
    expect(issues[0].comments).toBe(0);
  });

  it("網站打不開時看不到排程，不會誤報排程恢復了；別人開的同名 issue 不算", async () => {
    const { issues, run } = github([{ title: "[監控] 網站打不開", user: { login: "someone" } }]);
    await run(["cron"]);
    await run(["site"]);
    expect(issues.filter((i) => i.state === "open")).toHaveLength(3);
    await run([]);
    expect(issues.filter((i) => i.state === "open").map((i) => i.user.login)).toEqual(["someone"]);
  });
});

describe("狀態從 Cloudflare 的紀錄算", () => {
  it.each([
    ["都正常", { rounds: 1, good: 2, error: 0 }, { cron: "ok", errors: "ok" }],
    ["排程完全沒跑", { rounds: 0, good: 1, error: 19 }, { cron: "late", errors: "ok" }],
    ["只有一輪失敗", { rounds: 1, good: 1, error: 0 }, { cron: "ok", errors: "ok" }],
    ["連續失敗", { rounds: 1, good: 0, error: 0 }, { cron: "late", errors: "ok" }],
    ["錯誤變多", { rounds: 2, good: 2, error: 20 }, { cron: "ok", errors: "high" }],
  ])("%s", async (_name, counts, expected) => {
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      const query = String(init.body);
      return Response.json({ data: [{ n: query.includes("'error'") ? counts.error : query.includes("'ok'") ? counts.good : counts.rounds }] });
    });
    expect(await siteStatus()).toEqual(expected);
  });

  it("Worker 記下來訪、錯誤與排程結果，不記網址；監控和排程自己的錯誤不算", async () => {
    const points: unknown[][] = [];
    const env = { EVENTS: { writeDataPoint: (p: { blobs: unknown[] }) => points.push(p.blobs) }, APP_URL: "https://site.test", CRON_SECRET: "x", WORKER_SELF_REFERENCE: { fetch: async () => Response.json({}) } };
    const open = (path: string, status: number) => {
      const browser = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", referer: "https://www.google.com/" };
      return workerWith(() => new Response("", { status })).fetch(new Request(`https://site.test${path}`, { headers: browser }), env, {});
    };
    await open("/pricing?email=a@b.c", 200);
    await open("/pricing", 404);
    await open("/p/abc", 200);
    await open("/app", 500);
    await open("/api/health", 503);
    await expect(workerWith(() => { throw new Error("壞了"); }).fetch(new Request("https://site.test/"), env, {})).rejects.toThrow("壞了");
    expect(points.splice(0)).toEqual([["visit", "search"], ["error", ""], ["error", ""]]);

    await worker.scheduled({}, env);
    await expect(worker.scheduled({}, { ...env, WORKER_SELF_REFERENCE: { fetch: async () => new Response("no", { status: 500 }) } })).rejects.toThrow("排程失敗");
    expect(points).toEqual([["cron", "ok"], ["cron", "failed"]]);
  });
});

describe("備份與監控自己停掉", () => {
  const now = new Date();
  const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
  /** 警報狀態是全站共用的，這裡用自己的一份，不和同時在跑的測試互相影響 */
  let backup: string;
  let alerts: Set<string>;
  const db = {
    rpc: async (name: string, args?: { p_name: string; p_failing: boolean }) => {
      if (name === "last_backup") return { data: backup, error: null };
      if (name === "ops_alerts") return { data: [...alerts], error: null };
      if (args!.p_failing) alerts.add(args!.p_name);
      else alerts.delete(args!.p_name);
      return { data: null, error: null };
    },
  } as unknown as Db;
  /** 這段時間內收到幾次監控回報；null 是讀不到 */
  let reports: number | null;
  let asked = "";
  beforeEach(() => {
    vi.stubEnv("MONITOR_SECRET", "s");
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "a");
    vi.stubEnv("CLOUDFLARE_ANALYTICS_TOKEN", "t");
    vi.stubEnv("SMTP_URL", "smtp://127.0.0.1:55628");
    vi.stubEnv("MAIL_FROM", "hello@example.test");
    [backup, alerts, reports, mails.to] = [ago(1), new Set(), 1, 1];
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      asked = String(init.body);
      return reports === null ? new Response("", { status: 429 }) : Response.json({ data: [{ n: reports }] });
    });
  });

  it("備份超過 26 小時沒更新：通知一次，恢復再通知一次", async () => {
    backup = ago(25);
    await checkOps(db, now);
    expect(subjects()).toEqual([]);
    backup = ago(27);
    await checkOps(db, now);
    await checkOps(db, now);
    expect(subjects()).toEqual(["每日備份停了"]);
    backup = ago(1);
    await checkOps(db, now);
    await checkOps(db, now);
    expect(subjects()).toEqual(["每日備份恢復了"]);
  });

  it("監控 3 小時沒回報就通知；讀不到或沒啟用時不亂報", async () => {
    await checkOps(db, now);
    expect(asked).toContain("INTERVAL '180' MINUTE");
    reports = null;
    await checkOps(db, now);
    expect(subjects()).toEqual([]);
    reports = 0;
    await checkOps(db, now);
    reports = null;
    await checkOps(db, now);
    reports = 1;
    await checkOps(db, now);
    expect(subjects()).toEqual(["網站監控停了", "網站監控恢復了"]);
    reports = 0;
    vi.stubEnv("MONITOR_SECRET", "");
    await checkOps(db, now);
    expect(subjects()).toEqual([]);
  });

  it("信沒寄出去，或還沒有管理員可以收：不當成通知過，下次再寄", async () => {
    backup = ago(27);
    mails.fail = true;
    await expect(checkOps(db, now)).rejects.toThrow("寄不出去");
    mails.fail = false;
    mails.to = 0;
    expect(await checkOps(db, now)).toBe(0);
    subjects();
    mails.to = 1;
    expect(await checkOps(db, now)).toBe(1);
    expect(subjects()).toEqual(["每日備份停了"]);
  });

  it("從來沒備份過時，從資料庫建立的時間算起；警報記得住也清得掉；一般使用者不能呼叫", async () => {
    vi.unstubAllGlobals(); // 這裡要用真的資料庫
    const name = `test-${randomUUID()}`;
    const known = async () => (await admin.rpc("ops_alerts")).data!.includes(name);
    const set = async (failing: boolean) => expect((await admin.rpc("set_ops_alert", { p_name: name, p_failing: failing })).error).toBeNull();
    expect(await known()).toBe(false);
    await set(true);
    await set(true);
    expect(await known()).toBe(true);
    await set(false);
    expect(await known()).toBe(false);
    await sql(async (pg) => {
      await pg.query("begin");
      await pg.query("delete from ops.heartbeats");
      expect((await pg.query("select public.last_backup() = (select min(applied_at) from ops.migrations) as same")).rows).toEqual([{ same: true }]);
      await pg.query("rollback");
      const { rows } = await pg.query("select p.proname from pg_proc p where p.proname in ('last_backup', 'ops_alerts', 'set_ops_alert') and has_function_privilege('authenticated', p.oid, 'execute')");
      expect(rows).toEqual([]);
    });
  });
});

describe("/api/status 只給監控用", () => {
  const call = (handler: (request: Request) => Promise<Response>, secret?: string) => handler(new Request("https://site.test/api/status", { headers: secret ? { authorization: `Bearer ${secret}` } : {} }));

  it("沒帶密鑰、密鑰不對或根本沒設定時都拒絕", async () => {
    for (const handler of [GET, POST]) {
      vi.stubEnv("MONITOR_SECRET", "");
      expect((await call(handler, "")).status).toBe(401);
      vi.stubEnv("MONITOR_SECRET", "right");
      expect((await call(handler)).status).toBe(401);
      expect((await call(handler, "wrong")).status).toBe(401);
    }
    expect(await (await call(GET, "right")).json()).toEqual({ cron: "unknown", errors: "unknown" });
    // 不在 Workers 上，記不下來就要說
    expect((await call(POST, "right")).status).toBe(503);
  });
});
