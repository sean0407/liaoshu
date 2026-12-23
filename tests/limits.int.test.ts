import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { moderateAction } from "@/app/actions/admin";
import { signUpAction } from "@/app/actions/auth";
import { savePageAction, setPageStatusAction } from "@/app/actions/pages";
import { startLineEntryAction, submitEntryAction } from "@/app/actions/public-page";
import { reportPageAction } from "@/app/actions/report";
import { GET as challenge } from "@/app/api/challenge/route";
import { fanText } from "@/i18n/fan";
import { t } from "@/i18n/app";
import { requestLink, signUp } from "@/lib/accounts";
import { userDb } from "@/lib/db/client";
import { ingestAndProcess } from "@/lib/engine/process";
import { notifyLimits } from "@/lib/limits";
import { parseWebhook } from "@/lib/meta/webhook";
import { confirmEntry, getPublicPage, submitEntry } from "@/lib/pages/entries";
import { monthKey, PLANS } from "@/lib/plans";
import { acceptProof, makeChallenge } from "@/lib/proof-of-work";
import { limitKey } from "@/lib/rate-limit";
import { simulateMessage } from "@/lib/sim";
import { address, admin, closePage, content, createUser, join, newPage, randomIp, removeTenant, removeUser, send, sql, submit, tenant, type Tenant } from "./helpers/db";

// 免費額度（AC28）、擋機器人（AC24、AC31）、檢舉與停用。

const mocks = vi.hoisted(() => ({ ctx: null as unknown, admin: null as unknown, ip: "", sent: [] as { to: string; subject: string }[], failMail: false, failFor: [] as string[] }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after: (run: () => unknown) => void Promise.resolve().then(run) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }), headers: async () => new Headers() }));
vi.mock("@/lib/client-ip", () => ({ clientIp: async () => mocks.ip }));
vi.mock("@/lib/auth", () => ({ requireContext: async () => mocks.ctx, requirePlatformAdmin: async () => mocks.admin, requireUser: async () => null }));
vi.mock("@/lib/email/send", async (original) => ({
  ...(await original<object>()),
  mailReady: () => true,
  sendEmail: async (mail: { to: string; subject: string }) => {
    if (mocks.failMail || mocks.failFor.includes(mail.to)) throw new Error("寄信服務沒有回應");
    mocks.sent.push(mail);
  },
}));

let a: Tenant;
beforeAll(async () => {
  a = await tenant("小安手作", "free");
  mocks.admin = { db: admin };
});
afterAll(() => removeTenant(a));
beforeEach(async () => {
  vi.stubEnv("APP_URL", "https://liaoshu.test");
  mocks.ctx = { ...(a.ctx as object), plan: PLANS.free };
  mocks.ip = randomIp();
  mocks.sent.length = 0;
  mocks.failMail = false;
  await sql((db) => db.query("delete from public.rate_limits where key in ('sign-up-all', 'sign-up-alert')"));
});
afterEach(() => vi.unstubAllEnvs());

type Page = Awaited<ReturnType<typeof newPage>>;
const entryOf = (page: Page) => ({ slug: page.slug, revision: page.updated_at, picks: [0], consent: true, website: "" });
const proofFor = (page: Page) => makeChallenge(`entry:${page.slug}`).answer;
const use = (who: Tenant, kind: string, count: number) =>
  sql((db) => db.query("insert into public.usage_counters (workspace_id, month, kind, count) values ($1, $2, $3, $4) on conflict (workspace_id, month, kind) do update set count = excluded.count", [who.workspaceId, monthKey(), kind, count]));
const rowsOf = async (page: Page) => (await admin.from("page_entries").select("id", { count: "exact", head: true }).eq("page_id", page.id)).count;

describe("防機器人的題目", () => {
  it("算對一次就作廢；過期、改過、別的用途的答案都不行", async () => {
    const good = makeChallenge("signup").answer;
    expect(await acceptProof(admin, "entry:abcdef", good)).toBe(false);
    expect(await acceptProof(admin, "signup", good)).toBe(true);
    expect(await acceptProof(admin, "signup", good)).toBe(false);
    const old = makeChallenge("signup", Date.now() - 61 * 60_000).answer;
    const [expiry, salt, number, signature] = makeChallenge("signup").answer.split(".");
    const wrong = [expiry, salt, String((Number(number) + 1) % 3_000), signature].join(".");
    const longer = [(parseInt(expiry, 36) + 60_000).toString(36), salt, number, signature].join(".");
    for (const answer of [old, wrong, longer, "", null, "x".repeat(150)]) expect(await acceptProof(admin, "signup", answer)).toBe(false);
  });

  it("題目裡看不到答案；亂填用途拿不到題目", async () => {
    const response = await challenge(new Request("https://liaoshu.test/api/challenge?for=signup"));
    expect(Object.keys(await response.json()).sort()).toEqual(["iterations", "range", "salt", "signature", "target"]);
    expect(response.headers.get("cache-control")).toBe("no-store");
    for (const scope of ["", "admin", "entry:", "entry:../x"]) expect((await challenge(new Request(`https://liaoshu.test/api/challenge?for=${encodeURIComponent(scope)}`))).status).toBe(400);
  });
});

describe("AC24：大量送出", () => {
  it("機器人沒算題目、重複用同一個答案，換再多來源也進不來", async () => {
    const page = await newPage(a.workspaceId);
    const reused = proofFor(page);
    const attempts = [];
    for (let i = 0; i < 60; i += 1) {
      mocks.ip = randomIp();
      attempts.push(await submitEntryAction({ ...entryOf(page), email: address(), proof: i % 2 ? reused : "" }));
    }
    expect(attempts.filter((r) => r.ok)).toHaveLength(1);
    expect(await rowsOf(page)).toBe(1);
    expect(await startLineEntryAction({ slug: page.slug, revision: page.updated_at, picks: [0], proof: reused })).toMatchObject({ ok: false });
  });

  it("算了題目的同一個來源，送太多次一樣會被擋", async () => {
    const page = await newPage(a.workspaceId);
    const results: Awaited<ReturnType<typeof submitEntryAction>>[] = [];
    for (let i = 0; i < 200 && !results.some((r) => !r.ok); i += 1) results.push(await submitEntryAction({ ...entryOf(page), email: address(), proof: proofFor(page) }));
    expect(results.at(-1)).toEqual({ ok: false, error: "busy" });
  });

  it("同一個來源每天只能用掉免費商家一成的額度；付費方案跟著放寬", async () => {
    const who = await tenant("單一來源", "free");
    const page = await newPage(who.workspaceId);
    const ip = randomIp();
    const fill = (count: number) => sql((db) => db.query("insert into public.rate_limits (key, window_start, count) values ($1, now(), $2) on conflict (key) do update set count = $2", [limitKey("ip-workspace", `${who.workspaceId}:${ip}`), count]));
    const enter = () => submitEntry({ ...entryOf(page), email: address() }, { db: admin, send, ip });
    await fill(49);
    expect(await enter()).toMatchObject({ ok: true });
    expect(await enter()).toEqual({ ok: false, error: "busy" });
    await admin.from("workspaces").update({ plan: "starter" }).eq("id", who.workspaceId);
    expect(await enter()).toMatchObject({ ok: true });
    await removeTenant(who);
  });

  it("同一個信箱確認很多次，只算一位粉絲、一筆登記", async () => {
    const who = await tenant("重複參加", "free");
    const page = await newPage(who.workspaceId);
    const email = address();
    const links = [await submit(page, email), await submit(page, email)];
    for (const { link } of [...links, ...links]) await confirmEntry(link, admin);
    const { data } = await admin.rpc("page_room", { p_workspace: who.workspaceId, p_month: monthKey() }).single();
    expect(data).toEqual({ entries: 1, fans: 1 });
    await removeTenant(who);
  });
});

describe("AC31：大量註冊", () => {
  const form = (proof?: string) => {
    const data = new FormData();
    data.set("email", `bot-${randomUUID().slice(0, 8)}@example.test`);
    data.set("password", `Aa-${randomUUID()}`);
    if (proof) data.set("proof", proof);
    return data;
  };
  const register = (ip: string) => signUp({ email: address(), password: `Aa-${randomUUID()}`, browser: randomBytes(32).toString("base64url") }, { db: admin, send, ip });

  it("沒算題目不能註冊，也不寄信", async () => {
    const reused = makeChallenge("signup").answer;
    const results = [];
    for (let i = 0; i < 10; i += 1) {
      mocks.ip = randomIp();
      results.push(await signUpAction({}, form(i % 2 ? reused : undefined)));
    }
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results[0].error).toContain("再按一次");
    await vi.waitFor(() => expect(mocks.sent).toHaveLength(1));
  });

  it("換很多來源大量註冊，全平台一小時有上限", async () => {
    const boss = await createUser();
    await admin.from("platform_admins").insert({ user_id: boss.userId });
    await sql((db) => db.query("insert into public.rate_limits (key, window_start, count) values ('sign-up-all', now(), 500) on conflict (key) do update set count = 500, window_start = now()"));
    expect(await register(randomIp())).toBe("busy");
    expect(await register(randomIp())).toBe("busy");
    // 通知平台管理員，一天一次
    expect(mocks.sent.filter((m) => m.to === boss.email).map((m) => m.subject)).toEqual([t.ops.signUpFull(500).subject]);
    await removeUser(boss.userId);
  });

  it("少數來源用不完全平台的註冊數，重寄驗證信也不算在裡面", async () => {
    const all = () => sql(async (db) => (await db.query<{ count: number }>("select count from public.rate_limits where key = 'sign-up-all'")).rows[0]?.count ?? 0);
    const ip = randomIp();
    const results = [];
    for (let i = 0; i < 12; i += 1) results.push(await register(ip));
    expect(results.filter((r) => r === "sent")).toHaveLength(10);
    expect(await all()).toBe(10);
    await requestLink("email", { email: address() }, { db: admin, send, ip: randomIp() });
    expect(await all()).toBe(10);
  });
});

describe("AC28：免費額度", () => {
  it("本月登記滿了：不收新的、說清楚，已經寄出的確認信照樣能完成", async () => {
    const who = await tenant("額度", "free");
    const page = await newPage(who.workspaceId);
    const { link } = await submit(page);
    await use(who, "entry", 499);
    expect((await getPublicPage(admin, page.slug))!.full).toBe(false);
    await use(who, "entry", 500);
    expect((await getPublicPage(admin, page.slug))!).toMatchObject({ open: true, full: true });
    const again = () => submitEntry({ ...entryOf(page), email: address() }, { db: admin, send, ip: randomIp() });
    expect(await again()).toEqual({ ok: false, error: "full" });
    expect(fanText("zh-TW").errors.full).toContain("名額");
    expect(await confirmEntry(link, admin)).toMatchObject({ ok: true });
    // 下個月重新計算；升級方案馬上可以用
    expect((await getPublicPage(admin, page.slug, new Date(Date.now() + 32 * 86400_000)))!.full).toBe(false);
    await admin.from("workspaces").update({ plan: "starter" }).eq("id", who.workspaceId);
    expect(await again()).toMatchObject({ ok: true });
    await removeTenant(who);
  });

  it("粉絲滿 1,000 位時不收新的；自己加 LINE 好友的不算", async () => {
    const who = await tenant("名單", "free");
    const page = await newPage(who.workspaceId);
    const add = (n: number, source: string | null) => sql((db) => db.query("insert into public.people (workspace_id, source) select $1, $3 from generate_series(1, $2)", [who.workspaceId, n, source]));
    await add(999, null);
    await add(50, "line");
    expect((await getPublicPage(admin, page.slug))!.full).toBe(false);
    await add(1, null);
    expect((await getPublicPage(admin, page.slug))!.full).toBe(true);
    await removeTenant(who);
  });

  it("刪除粉絲不會讓本月的登記數變少", async () => {
    const who = await tenant("刪除", "free");
    const person = await join(await newPage(who.workspaceId));
    await admin.rpc("delete_person", { p_workspace: who.workspaceId, p_person: person });
    const { data } = await who.client.rpc("page_room", { p_workspace: who.workspaceId, p_month: monthKey() }).single();
    expect(data).toEqual({ entries: 1, fans: 0 });
    // 別的客戶查不到
    expect((await a.client.rpc("page_room", { p_workspace: who.workspaceId, p_month: monthKey() }).single()).data).toEqual({ entries: 0, fans: 0 });
    await removeTenant(who);
  });

  it("最多同時上線 3 個；截止的不算，但改期重新開放要算", async () => {
    const who = await tenant("上線", "free");
    mocks.ctx = { ...(who.ctx as object), plan: PLANS.free };
    const live = [await newPage(who.workspaceId), await newPage(who.workspaceId), await newPage(who.workspaceId)];
    const draft = await newPage(who.workspaceId, { status: "paused" });
    const blocked = { ok: false, error: t.limits.livePages("免費版", 3) };
    expect(await setPageStatusAction(draft.id, "live")).toMatchObject(blocked);
    await closePage(live[0].id);
    expect(await setPageStatusAction(draft.id, "live")).toMatchObject({ ok: true });
    const save = await savePageAction({ id: live[0].id, title: "活動", locale: "zh-TW", tags: [], endsAt: null, content: content() });
    expect(save).toMatchObject(blocked);
    await removeTenant(who);
  });

  it("兩個分頁同時按上線、直接改資料庫的截止時間，都不能超過上限", async () => {
    const who = await tenant("同時上線", "free");
    mocks.ctx = { ...(who.ctx as object), plan: PLANS.free };
    await newPage(who.workspaceId);
    await newPage(who.workspaceId);
    const waiting = await Promise.all(Array.from({ length: 4 }, () => newPage(who.workspaceId, { status: "paused" })));
    const results = await Promise.all(waiting.map((page) => setPageStatusAction(page.id, "live")));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const ended = await newPage(who.workspaceId);
    await closePage(ended.id);
    const { error } = await who.client.from("activity_pages").update({ ends_at: null }).eq("id", ended.id);
    expect(error?.message).toContain("live_pages_full");
    // 已經上線的照樣能改截止時間
    expect((await who.client.from("activity_pages").update({ ends_at: new Date(Date.now() + 86400_000).toISOString() }).eq("id", waiting[results.findIndex((r) => r.ok)].id)).error).toBeNull();
    await removeTenant(who);
  });

  it("資料庫裡的上線數上限和方案表相同", async () => {
    for (const plan of Object.values(PLANS)) expect((await admin.rpc("live_page_limit", { p_plan: plan.id })).data).toBe(plan.livePages);
  });

  it("寄不出去的客戶不會擋住其他人的通知", async () => {
    const stuck = await Promise.all(Array.from({ length: 4 }, (_, i) => tenant(`寄不到${i}`, "free")));
    const who = await tenant("寄得到", "free");
    const month = monthKey();
    for (const one of [...stuck, who]) await use(one, "entry", 500);
    mocks.failFor = stuck.map((s) => s.email);
    for (let i = 0; i < 60 && !mocks.sent.some((m) => m.to === who.email); i += 1) await notifyLimits(admin);
    expect(mocks.sent.some((m) => m.to === who.email)).toBe(true);
    expect((await admin.from("limit_notices").select("workspace_id").eq("month", month).in("workspace_id", stuck.map((s) => s.workspaceId))).data).toEqual([]);
    mocks.failFor = [];
    for (const one of [...stuck, who]) await removeTenant(one);
  });

  it("用完時每一項每個月只通知擁有者一次；信沒寄成功下次再寄", async () => {
    const who = await tenant("通知", "free");
    await use(who, "entry", 500);
    await use(who, "ai_live", 49);
    const mine = () => mocks.sent.filter((m) => m.to === who.email);
    const settle = async () => {
      for (let i = 0; i < 20 && (await notifyLimits(admin)) > 0; i += 1);
    };
    mocks.failMail = true;
    await notifyLimits(admin);
    mocks.failMail = false;
    await settle();
    expect(mine().map((m) => m.subject)).toEqual([t.limits.mail("entry").subject]);
    await use(who, "ai_live", 50);
    await settle();
    await settle();
    expect(mine()).toHaveLength(2);
    expect(t.limits.mail("entry").body).toContain("不會自動扣款");
    await removeTenant(who);
  });
});

describe("檢舉與停用", () => {
  const report = (page: Page, detail = "") => reportPageAction({ slug: page.slug, reason: "scam", detail, proof: makeChallenge(`report:${page.slug}`).answer });

  it("同一個來源只算一次，第一次才通知平台；沒算題目不收", async () => {
    const boss = await createUser("boss");
    await sql((db) => db.query("insert into public.platform_admins (user_id) values ($1)", [boss.userId]));
    const page = await newPage(a.workspaceId, { title: `檢舉${randomUUID()}` });
    // 本機可能還有別的測試留下的管理員，只看有沒有寄、寄幾輪
    const told = () => mocks.sent.filter((m) => m.subject.includes(page.title));
    expect(await reportPageAction({ slug: page.slug, reason: "scam", detail: "", proof: "" })).toBe("failed");
    expect(await report(page, "要我先匯款")).toBe("done");
    expect(await report(page)).toBe("done");
    await vi.waitFor(() => expect(told().length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 100));
    const first = told().length;
    expect(new Set(told().map((m) => m.to)).size).toBe(first);
    mocks.ip = randomIp();
    expect(await report(page)).toBe("done");
    const { data } = await admin.from("page_reports").select("detail, reporter").eq("page_id", page.id).order("created_at");
    expect(data!.map((r) => r.detail)).toEqual(["要我先匯款", ""]);
    expect(JSON.stringify(data)).not.toContain(mocks.ip);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(told()).toHaveLength(first);
    await removeUser(boss.userId);
  });

  it("客戶自己看不到、也改不了檢舉與停用狀態", async () => {
    const page = await newPage(a.workspaceId);
    await report(page);
    expect((await a.client.from("page_reports").select("*")).error).not.toBeNull();
    expect((await a.client.from("workspaces").update({ suspended_at: null }).eq("id", a.workspaceId)).error).not.toBeNull();
    expect((await a.client.from("activity_pages").update({ blocked_at: null }).eq("id", page.id)).error).not.toBeNull();
    expect((await a.client.rpc("set_suspended", { p_workspace: a.workspaceId, p_reason: "x" })).error).not.toBeNull();
    expect((await a.client.rpc("set_page_blocked", { p_page: page.id, p_blocked: false })).error).not.toBeNull();
    expect((await a.client.from("limit_notices").select("*")).error).not.toBeNull();
  });

  it("停用活動：打不開、已經寄出的確認連結也不能完成、主辦人不能重新上線；解除後可以", async () => {
    const page = await newPage(a.workspaceId);
    const { link } = await submit(page);
    await report(page);
    expect(await moderateAction("block", page.id)).toMatchObject({ ok: true });
    expect(await getPublicPage(admin, page.slug)).toBeNull();
    expect(await confirmEntry(link, admin)).toMatchObject({ ok: false });
    expect(await setPageStatusAction(page.id, "live")).toMatchObject({ ok: false, error: expect.stringContaining("平台停用") });
    expect((await admin.from("page_reports").select("resolved_at").eq("page_id", page.id).single()).data!.resolved_at).not.toBeNull();
    expect(await moderateAction("unblock", page.id)).toMatchObject({ ok: true });
    await admin.from("activity_pages").update({ status: "paused" }).eq("workspace_id", a.workspaceId);
    expect(await setPageStatusAction(page.id, "live")).toMatchObject({ ok: true });
    expect(await confirmEntry(link, admin)).toMatchObject({ ok: true });
  });

  it("停用帳號：活動打不開、事件不處理、排隊中的訊息與群發停止；恢復後照常", async () => {
    const who = await tenant("濫用", "free");
    const page = await newPage(who.workspaceId);
    const { link } = await submit(page);
    const channel = (await admin.from("channels").insert({ workspace_id: who.workspaceId, platform: "instagram", mode: "simulated", status: "connected", external_id: `ig_${randomUUID()}`, name: "帳號" }).select("*").single()).data!;
    const say = (user: string) => ingestAndProcess(admin, parseWebhook(simulateMessage(channel, { id: user, username: user }, { text: "嗨" })));
    await say("early");
    const contact = (await admin.from("contacts").select("id").eq("channel_id", channel.id).single()).data!;
    const queued = (await admin.from("messages").insert({ workspace_id: who.workspaceId, channel_id: channel.id, contact_id: contact.id, direction: "out", kind: "dm", source: "system", status: "queued", body: "等一下" }).select("id").single()).data!;
    const blast = (await admin.from("broadcasts").insert({ id: randomUUID(), workspace_id: who.workspaceId, kind: "email", subject: "新品", body: "內容", total: 1, created_by: who.userId }).select("id").single()).data!;

    expect(await moderateAction("suspend", who.workspaceId)).toMatchObject({ ok: true });
    expect(await getPublicPage(admin, page.slug)).toBeNull();
    expect(await confirmEntry(link, admin)).toMatchObject({ ok: false });
    expect((await admin.from("messages").select("status").eq("id", queued.id).single()).data!.status).toBe("failed");
    expect((await admin.from("broadcasts").select("status").eq("id", blast.id).single()).data!.status).toBe("stopped");
    await say("late");
    const people = async () => (await admin.from("contacts").select("external_user_id").eq("channel_id", channel.id)).data!.map((c) => c.external_user_id);
    expect(await people()).toEqual(["early"]);

    expect(await moderateAction("restore", who.workspaceId)).toMatchObject({ ok: true });
    expect(await confirmEntry(link, admin)).toMatchObject({ ok: true });
    await say("back");
    expect((await people()).sort()).toEqual(["back", "early"]);
    await removeTenant(who);
  });

  it("停用中的帳號進不了後台", async () => {
    const who = await tenant("停用登入", "free");
    await admin.rpc("set_suspended", { p_workspace: who.workspaceId, p_reason: "測試" });
    const { data } = await userDb(who.userId).from("workspace_members").select("workspaces (suspended_at)").single();
    expect(data!.workspaces!.suspended_at).not.toBeNull();
    await removeTenant(who);
  });
});
