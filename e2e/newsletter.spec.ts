import { mkdirSync } from "node:fs";
import { expect } from "@playwright/test";
import { layoutProblems, mailHtml, mailLink, newEmail, newTenant, signInAs, sql, test } from "./helpers";

// 商家寫電子報、先寄給自己看、寄給粉絲；粉絲真的收到信（本機測試信箱），從信裡退訂後就不在名單上。

const SCREENS = "e2e-results/screens";
const LONG = "台北市信義區一個名字非常非常長的路段一百二十三巷四十五弄六十七號八樓之九工作室";
test.beforeAll(() => mkdirSync(SCREENS, { recursive: true }));

for (const [name, width] of [["320", 320], ["375", 375], ["desktop", 1200]] as const) {
  test(`寄電子報與退訂（${name}）`, async ({ browser }) => {
    const shop = await newTenant("小安美妝與她的朋友們一起開的手作保養品工作室");
    const fans = [newEmail("fan"), newEmail("fan")];
    const owner = await sql(async (db) => {
      for (const email of fans) {
        const { rows } = await db.query("insert into public.people (workspace_id, tags, first_reachable_at) values ($1, '{新課程}', now()) returning id", [shop.workspaceId]);
        await db.query("insert into public.contact_points (workspace_id, person_id, kind, value, value_key, verified_at) values ($1, $2, 'email', $3, $3, now())", [shop.workspaceId, rows[0].id, email]);
      }
      return (await db.query<{ email: string }>("select email from accounts.users where id = $1", [shop.userId])).rows[0].email;
    });
    const context = await browser.newContext({ viewport: { width, height: 740 }, hasTouch: width < 768, isMobile: width < 768 });
    await signInAs(context, shop.userId);
    const page = await context.newPage();
    const shot = async (step: string, target = page) => {
      expect.soft(await layoutProblems(target), step).toEqual([]);
      await target.screenshot({ path: `${SCREENS}/newsletter-${step}-${name}.png`, fullPage: true });
    };
    const subject = `${name}：新的課程開放報名了，早鳥價只到這個星期日晚上`;

    // 沒有連 LINE 也能寄
    await page.goto("/app/broadcasts", { waitUntil: "networkidle" });
    await shot("empty");
    await page.getByRole("link", { name: "寫一則消息" }).first().click();
    await expect(page.getByText("會傳給 2 位粉絲。")).toBeVisible();
    await expect(page.getByText("這個月還能寄 1,000 封。")).toBeVisible();
    await page.getByRole("button", { name: "先寄一封給自己" }).click();
    await expect(page.getByText("先寫標題再寄出。")).toBeVisible();
    await page.getByLabel("標題").fill(subject);
    await page.getByLabel("內容", { exact: true }).fill(`嗨，\n\n新的課程開放報名了。${"這一堂會帶你做出自己的第一瓶保養品。".repeat(6)}\n\n看更多：https://example.test/${"very-long-path-".repeat(8)}`);
    await page.getByLabel("你的聯絡地址").fill(LONG);
    await page.getByRole("button", { name: "先寄一封給自己" }).click();
    await expect(page.getByText(`寄到 ${owner} 了。`)).toBeVisible();
    await mailLink(owner, /試寄.*新的課程/, /https?:\/\/\S+\/u\/\S+/);
    await shot("filled");

    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "傳給 2 位" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: subject }).getByText("已送出")).toBeVisible({ timeout: 15_000 });
    await shot("sent");

    // 粉絲沒有登入，用手機打開信裡的連結
    const anonymous = await browser.newContext({ viewport: { width, height: 740 }, locale: name === "375" ? "en-US" : "zh-TW" });
    const fan = await anonymous.newPage();
    const link = await unsubscribeLink(fans[0]);
    await fan.setContent(await mailHtml(fans[0], /新的課程/));
    await shot("mail", fan);
    await fan.goto(link);
    await shot("unsubscribe", fan);
    expect(await optedOut(fans[0])).toBe(false);
    await fan.getByRole("button", { name: name === "375" ? "Unsubscribe" : "確認退訂" }).click();
    await expect(fan.getByRole("status")).toContainText(name === "375" ? "You’re unsubscribed" : "已經退訂了");
    await shot("unsubscribed", fan);
    expect(await optedOut(fans[0])).toBe(true);
    await fan.goto(link.slice(0, -1) + (link.endsWith("A") ? "B" : "A"));
    await shot("unsubscribe-wrong", fan);
    await expect(fan.getByRole("button")).toHaveCount(0);

    // 名單少一位；粉絲頁看得到原因
    await page.goto("/app/broadcasts/new", { waitUntil: "networkidle" });
    await expect(page.getByText("會傳給 1 位粉絲。")).toBeVisible();
    await expect(page.getByLabel("你的聯絡地址")).toHaveValue(LONG);
    await page.goto("/app/fans", { waitUntil: "networkidle" });
    await expect(page.getByText("已退訂電子報")).toBeVisible();
    await shot("fans");

    // 暫停中：不能寄，紀錄頁寫明原因
    await sql((db) => db.query("insert into public.email_pauses (workspace_id, reason) values ($1, 'complained')", [shop.workspaceId]));
    await page.goto("/app/broadcasts/new", { waitUntil: "networkidle" });
    await expect(page.getByText("電子報暫停中")).toBeVisible();
    await shot("paused");
    await page.goto("/app/broadcasts", { waitUntil: "networkidle" });
    await shot("paused-list");
    await context.close();
    await anonymous.close();
  });
}

const optedOut = (email: string) => sql(async (db) => (await db.query("select opted_out_at from public.contact_points where value = $1", [email])).rows[0].opted_out_at !== null);

/** 信裡第一個連結是內容的，最後一個是退訂的 */
const unsubscribeLink = (email: string) => mailLink(email, /新的課程/, /https?:\/\/\S+\/u\/\S+/);
