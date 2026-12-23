import { mkdirSync } from "node:fs";
import { expect } from "@playwright/test";
import { layoutProblems, newTenant, signInAs, sql, test } from "./helpers";

// 等你回覆的清單、電腦三欄（AC19），以及通知設定與收到通知時的處理（AC18 的本機部分，真手機另外測）。

const SCREENS = "e2e-results/screens";
test.beforeAll(() => mkdirSync(SCREENS, { recursive: true }));

async function waitingFan(workspaceId: string, name: string, text: string, minutesAgo: number) {
  return sql(async (db) => {
    const found = await db.query("select id from public.channels where workspace_id = $1 and name = '小安手作'", [workspaceId]);
    const channel = found.rows[0]?.id ?? (await db.query("insert into public.channels (workspace_id, platform, mode, external_id, name) values ($1, 'instagram', 'simulated', 'sim_' || gen_random_uuid(), '小安手作') returning id", [workspaceId])).rows[0].id;
    const { rows } = await db.query("insert into public.contacts (workspace_id, channel_id, external_user_id, username, last_inbound_at) values ($1, $2, $3, $3, now() - $4 * interval '1 minute') returning id", [workspaceId, channel, name, minutesAgo]);
    await db.query("insert into public.messages (workspace_id, channel_id, contact_id, direction, kind, body, source, status, external_id) values ($1, $2, $3, 'in', 'dm', $4, 'user', 'received', gen_random_uuid()::text)", [workspaceId, channel, rows[0].id, text]);
    await db.query("select public.mark_waiting($1, 'message', now() - $2 * interval '1 minute')", [rows[0].id, minutesAgo]);
    return rows[0].id as string;
  });
}

for (const [name, width] of [["320", 320], ["375", 375], ["desktop", 1440]] as const) {
  test(`處理等你回覆的粉絲（${name}）`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 800 });
    const { userId, workspaceId } = await newTenant("小安手作");
    await signInAs(context, userId);
    const shot = async (step: string) => {
      expect.soft(await layoutProblems(page), step).toEqual([]);
      await page.screenshot({ path: `${SCREENS}/waiting-${step}-${name}.png`, fullPage: true });
    };
    await waitingFan(workspaceId, "late_fan", "請問還有名額嗎？", 10);
    await waitingFan(workspaceId, "early_fan", "可以幫我留一組嗎？", 300);

    await page.goto("/app", { waitUntil: "networkidle" });
    await page.getByRole("link", { name: /有 2 位粉絲在等你回覆/ }).click();
    const list = page.getByRole("region", { name: "對話清單" });
    // 等最久的排第一個
    await expect(list.getByRole("listitem").first()).toContainText("early_fan");
    // 手機選單會捲到目前這一頁
    await expect(page.getByRole("navigation", { name: "主選單" }).getByRole("link", { name: "收件匣" })).toBeInViewport({ ratio: 1 });
    await shot("list");

    await list.getByRole("link", { name: /early_fan/ }).click();
    await expect(page.getByText("可以幫我留一組嗎？")).toBeVisible();
    const details = page.getByRole("region", { name: "粉絲資料" });
    if (width > 1000) await expect(details).toBeVisible();
    else await expect(details).toBeHidden();
    await shot("thread");
    await page.getByRole("textbox", { name: "回覆內容" }).fill("幫你留好了！");
    await page.getByRole("button", { name: "送出" }).click();
    await expect(page.getByText("已送出。")).toBeVisible();

    await page.goto("/app/inbox", { waitUntil: "networkidle" });
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await list.getByRole("link", { name: /late_fan/ }).click();
    await page.getByRole("button", { name: "不用回覆" }).click();
    await expect(page.getByRole("button", { name: /不用回覆|處理中/ })).toHaveCount(0);
    await page.goto("/app/inbox", { waitUntil: "networkidle" });
    await expect(page.getByText("沒有人在等你回覆。")).toBeVisible();
    await shot("empty");
    await page.getByRole("link", { name: "看全部對話" }).click();
    await expect(list.getByRole("listitem")).toHaveCount(2);
  });
}

test("開啟通知，收到後點開是那段對話", async ({ page, context, baseURL }) => {
  const { userId, workspaceId } = await newTenant("小安手作");
  await signInAs(context, userId);
  const fan = await waitingFan(workspaceId, "amy", "在嗎", 1);
  await context.grantPermissions(["notifications"]);
  // 測試環境連不到瀏覽器廠商的推播服務，訂閱這一步用假的
  await page.addInitScript(() => {
    let current: unknown = null;
    PushManager.prototype.subscribe = async function () {
      const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
      const encode = (value: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(value as ArrayBuffer))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
      const json = { endpoint: `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`, keys: { p256dh: encode(await crypto.subtle.exportKey("raw", pair.publicKey)), auth: encode(crypto.getRandomValues(new Uint8Array(16))) } };
      current = { endpoint: json.endpoint, toJSON: () => json, unsubscribe: async () => ((current = null), true) };
      return current as PushSubscription;
    };
    PushManager.prototype.getSubscription = async () => current as PushSubscription | null;
  });
  await page.goto("/app/settings", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "在這台裝置開啟通知" }).click();
  await expect(page.getByText("這台裝置會收到通知", { exact: true })).toBeVisible();
  const devices = () => sql(async (db) => (await db.query("select count(*)::int as n from public.push_devices where user_id = $1", [userId])).rows[0].n as number);
  expect(await devices()).toBe(1);

  // 測試用的瀏覽器不會真的顯示通知，所以在服務程式裡直接觸發，看它要顯示什麼、點了打開哪裡
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const result = await worker.evaluate(
    async ([payload, url]) => {
      const scope = self as unknown as { registration: object; clients: object; dispatchEvent(event: Event): boolean };
      const shown: { title: string; options: { body: string; data: { url: string } } }[] = [];
      const opened: string[] = [];
      const waits: Promise<unknown>[] = [];
      const fire = async (type: string, fields: object) => {
        scope.dispatchEvent(Object.assign(new Event(type), { waitUntil: (work: Promise<unknown>) => waits.push(work) }, fields));
        await Promise.all(waits);
      };
      Object.defineProperty(scope.registration, "showNotification", { value: async (title: string, options: never) => shown.push({ title, options }) });
      Object.defineProperty(scope.clients, "matchAll", { value: async () => [] });
      Object.defineProperty(scope.clients, "openWindow", { value: async (target: string) => opened.push(target) });
      await fire("push", { data: { json: () => JSON.parse(payload) } });
      await fire("push", { data: null });
      for (const target of [url, "https://evil.example/app", "/logout"]) await fire("notificationclick", { notification: { close() {}, data: { url: target } } });
      return { shown: shown.map((n) => [n.title, n.options.body]), opened };
    },
    [JSON.stringify({ title: "amy在等你回覆", body: "在「小安手作」傳了訊息", tag: fan, url: `/app/inbox?c=${fan}` }), `/app/inbox?c=${fan}`],
  );
  expect(result.shown).toEqual([["amy在等你回覆", "在「小安手作」傳了訊息"], ["聊熟", ""]]);
  expect(result.opened).toEqual([`${baseURL}/app/inbox?c=${fan}`, `${baseURL}/app/inbox`, `${baseURL}/app/inbox`]);

  await page.getByRole("button", { name: "關閉" }).click();
  await expect(page.getByRole("button", { name: "在這台裝置開啟通知" })).toBeVisible();
  expect(await devices()).toBe(0);
});

test("主畫面設定與圖示都讀得到", async ({ request }) => {
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({ name: "聊熟", display: "standalone", start_url: "/app/inbox" });
  for (const path of ["/sw.js", "/badge.png", "/icon.svg", "/apple-icon.png", ...manifest.icons.map((i: { src: string }) => i.src)]) expect((await request.get(path)).status(), path).toBe(200);
});

test.describe("iPhone", () => {
  test.use({ viewport: { width: 320, height: 740 }, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1" });
  test("還沒加到主畫面時，說明怎麼加", async ({ page, context }) => {
    const { userId } = await newTenant("小安手作");
    await signInAs(context, userId);
    // iPhone 的 Safari 要從主畫面打開才有這個功能
    await page.addInitScript(() => Reflect.deleteProperty(window, "PushManager"));
    await page.goto("/app/settings", { waitUntil: "networkidle" });
    await expect(page.getByText("選「加入主畫面」。")).toBeVisible();
    expect.soft(await layoutProblems(page)).toEqual([]);
    await page.screenshot({ path: `${SCREENS}/push-iphone-320.png`, fullPage: true });
  });
});
