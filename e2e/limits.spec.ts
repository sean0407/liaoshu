import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { expect } from "@playwright/test";
import { layoutProblems, newTenant, signInAs, sql, turnOnTwoStep, test } from "./helpers";

// 額度用完的活動頁、粉絲檢舉、平台停用活動與帳號：從畫面走一次，並看手機版面。

const SCREENS = "e2e-results/screens";
const LONG = "小安美妝與她的秋冬限定保養聯名企劃官方旗艦店台北信義";
test.beforeAll(() => mkdirSync(SCREENS, { recursive: true }));

const content = { kind: "claim", theme: "leaf", organizer: LONG.slice(0, 26), intro: "嗨", questions: [], results: [], giftName: "整理表", thanks: "謝謝", giftUrl: "https://gift.example.com/a", rules: "", winners: 1 };
const livePage = (workspaceId: string) =>
  sql(async (db) => (await db.query<{ id: string; slug: string }>("insert into public.activity_pages (workspace_id, slug, title, status, content) values ($1, substr(replace(gen_random_uuid()::text, '-', ''), 1, 12), $2, 'live', $3) returning id, slug", [workspaceId, `${LONG}活動`, content])).rows[0]);

for (const width of [320, 375]) {
  test(`檢舉、停用活動、停用帳號（${width}）`, async ({ browser }) => {
    test.setTimeout(120_000);
    // 每次用不同的店名，不會認到以前留下的資料
    const shopName = `${LONG}${width}${randomUUID().slice(0, 4)}`;
    const phone = { viewport: { width, height: 740 }, hasTouch: true, isMobile: true, locale: "zh-TW" };
    const [shop, boss] = [await newTenant(shopName), await newTenant("平台")];
    await sql((db) => db.query("insert into public.platform_admins (user_id) values ($1)", [boss.userId]));
    await sql((db) => turnOnTwoStep(db, boss.userId));
    // 平台管理先列最早的 200 筆檢舉；本機跑很多次之後，以前留下的會把這次的擠到後面
    await sql((db) => db.query("update public.page_reports set resolved_at = now() where resolved_at is null and created_at < now() - interval '10 minutes' and workspace_id in (select id from public.workspaces where name like $1)", [`${LONG}%`]));
    const activity = await livePage(shop.workspaceId);
    const fan = await (await browser.newContext(phone)).newPage();
    const adminContext = await browser.newContext(phone);
    await signInAs(adminContext, boss.userId);
    const admin = await adminContext.newPage();
    const ownerContext = await browser.newContext(phone);
    await signInAs(ownerContext, shop.userId);
    const owner = await ownerContext.newPage();
    const shot = async (page: typeof fan, name: string) => {
      expect.soft(await layoutProblems(page), name).toEqual([]);
      await page.screenshot({ path: `${SCREENS}/${name}-${width}.png`, fullPage: true });
    };

    // 粉絲從活動頁的頁尾檢舉
    await fan.goto(`/p/${activity.slug}`);
    await fan.getByRole("link", { name: "檢舉" }).click();
    await fan.getByRole("button", { name: "送出檢舉" }).click();
    await expect(fan.getByRole("alert").filter({ hasText: "先選一個原因" })).toBeVisible();
    await fan.getByLabel("詐騙，或要求先付錢").check();
    await fan.getByLabel("補充說明").fill("對方要我先匯款才給獎品");
    await fan.getByRole("button", { name: "送出檢舉" }).click();
    await expect(fan.getByText("謝謝你告訴我們")).toBeVisible();
    await shot(fan, "report-done");

    // 額度用完
    await sql((db) => db.query("insert into public.usage_counters (workspace_id, month, kind, count) values ($1, date_trunc('month', now() at time zone 'Asia/Taipei')::date, 'entry', 500)", [shop.workspaceId]));
    await fan.goto(`/p/${activity.slug}`);
    await expect(fan.getByText("名額已經滿了")).toBeVisible();
    await shot(fan, "p-full");
    await owner.goto("/app");
    await expect(owner.getByText("已經到免費額度的上限")).toBeVisible();
    await shot(owner, "app-full");

    // 平台停用活動
    admin.on("dialog", (dialog) => dialog.accept());
    await admin.goto("/admin");
    const row = admin.getByRole("listitem").filter({ hasText: "對方要我先匯款才給獎品" }).filter({ hasText: shopName });
    await row.getByRole("button", { name: "停用這個活動" }).click();
    await expect(row).toHaveCount(0);
    expect((await fan.goto(`/p/${activity.slug}`))!.status()).toBe(404);
    await owner.goto(`/app/pages/${activity.id}`);
    await expect(owner.getByText("由平台停用")).toBeVisible();
    await expect(owner.getByRole("button", { name: "重新上線" })).toHaveCount(0);
    await shot(owner, "page-blocked");

    // 處理錯了可以恢復，主辦人再自己上線
    const stopped = admin.getByRole("listitem").filter({ hasText: shopName }).filter({ has: admin.getByRole("button", { name: "恢復活動" }) });
    await expect(stopped).toBeVisible();
    await shot(admin, "admin-blocked");
    await stopped.getByRole("button", { name: "恢復活動" }).click();
    await expect(stopped).toHaveCount(0);
    await owner.reload();
    await owner.getByRole("button", { name: "重新上線" }).click();
    await expect(owner.getByRole("button", { name: "暫停" })).toBeVisible();

    // 用信箱搜尋：找得到，信箱不會出現在網址
    await admin.getByRole("searchbox").fill(shop.email);
    await admin.getByRole("button", { name: "搜尋" }).click();
    await expect(admin.getByText("共 1 個", { exact: false })).toBeVisible();
    expect(admin.url()).toMatch(/\/admin$/);
    await shot(admin, "admin-search");
    await admin.getByRole("button", { name: "看全部" }).click();
    await expect(admin.getByRole("button", { name: "看全部" })).toHaveCount(0);

    // 停用整個帳號，再恢復
    const workspace = admin.getByRole("list", { name: "客戶" }).getByRole("listitem").filter({ hasText: shopName }).first();
    await workspace.getByRole("button", { name: "停用整個帳號" }).click();
    await expect(workspace.getByText("已停用")).toBeVisible();
    await owner.goto("/app/pages");
    await expect(owner).toHaveURL(/\/suspended$/);
    await shot(owner, "suspended");
    await workspace.getByRole("button", { name: "恢復帳號" }).click();
    await expect(workspace.getByText("已停用")).toHaveCount(0);
    await owner.goto("/app/pages");
    await expect(owner).toHaveURL(/\/app\/pages$/);
    await sql((db) => db.query("delete from public.workspaces where id = $1", [shop.workspaceId]));
  });
}

test("頁面的程式還沒載入完時不能送出，信箱與密鑰不會跑到網址上", async ({ browser }) => {
  const shop = await newTenant("還沒載入");
  const { slug } = await livePage(shop.workspaceId);
  const context = await browser.newContext({ javaScriptEnabled: false });
  await signInAs(context, shop.userId);
  const page = await context.newPage();
  const blocked = async (path: string, button: string) => {
    await page.goto(path);
    await expect(page.locator("button[type=submit]", { hasText: button })).toBeDisabled();
  };
  await blocked(`/p/${slug}/report`, "送出檢舉");
  await blocked(`/p/${slug}`, "寄給我");
  await blocked("/app/channels/line", "連結並檢查");
  await blocked("/app/pages/new", "做出草稿");
  await sql((db) => db.query("delete from public.workspaces where id = $1", [shop.workspaceId]));
});
