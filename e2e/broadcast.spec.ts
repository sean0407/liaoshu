import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { expect } from "@playwright/test";
import { layoutProblems, signInAs, sql, test } from "./helpers";
import { seedHeavyWorkspace, type Seed } from "./seed";

// 商家寫一則 LINE 消息：選標籤、看人數、確認、送出，紀錄頁看得到結果。

const SCREENS = "e2e-results/screens";
let seed: Seed;
test.beforeAll(async () => {
  mkdirSync(SCREENS, { recursive: true });
  seed = await seedHeavyWorkspace();
  // 模擬帳號底下三位粉絲，其中兩位有標籤
  await sql(async (db) => {
    for (let i = 0; i < 3; i++) {
      const { rows } = await db.query("insert into public.contacts (workspace_id, channel_id, external_user_id, display_name) values ($1, $2, $3, $4) returning id", [seed.ws, seed.lineReady, `sim-${randomUUID()}`, `模擬粉絲${i}`]);
      await db.query("select public.line_fan($1, true, now())", [rows[0].id]);
      if (i < 2) await db.query("update public.people set tags = '{新課程}' where id = (select person_id from public.contacts where id = $1)", [rows[0].id]);
    }
  });
});

for (const [name, width] of [["320", 320], ["375", 375], ["desktop", 1200]] as const) {
  test(`發一則消息（${name}）`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height: 740 }, hasTouch: width < 768, isMobile: width < 768 });
    await signInAs(context, seed.userId);
    const page = await context.newPage();
    const shot = (step: string) => page.screenshot({ path: `${SCREENS}/broadcast-${step}-${name}.png`, fullPage: true });
    const body = `${name}：新的課程開放報名了，早鳥價到這個星期日。\n想要的人點下面看。`;

    await page.goto("/app/broadcasts", { waitUntil: "networkidle" });
    await page.getByRole("link", { name: "寫一則消息" }).click();
    await page.getByRole("button", { name: /^用什麼傳/ }).click();
    await page.getByRole("button", { name: "LINE：LINE 模擬帳號", exact: true }).click();
    await expect(page.getByText("會傳給 3 位粉絲。")).toBeVisible();
    const tags = page.getByRole("group", { name: "傳給誰" });
    const more = tags.getByRole("button", { name: /^還有/ });
    if (await more.isVisible()) await more.click();
    await tags.getByRole("button", { name: "新課程", exact: true }).click();
    await expect(page.getByText("會傳給 2 位粉絲。")).toBeVisible();
    await page.getByLabel("內容", { exact: true }).fill(body);
    await page.getByRole("button", { name: /^按鈕：/ }).click();
    await page.getByRole("group", { name: "按鈕" }).getByRole("button").first().click();
    await expect(page.getByLabel("按鈕上的字")).toHaveValue("看活動");
    await shot("filled");
    expect.soft(await layoutProblems(page)).toEqual([]);

    // 取消就不送
    page.once("dialog", (dialog) => dialog.dismiss());
    await page.getByRole("button", { name: "傳給 2 位" }).click();
    await expect(page).toHaveURL(/\/new/);
    let asked = "";
    page.once("dialog", (dialog) => {
      asked = dialog.message();
      return dialog.accept();
    });
    await page.getByRole("button", { name: "傳給 2 位" }).click();
    await expect(page.getByRole("status")).toContainText("開始傳送了");
    expect(asked).toContain("2 位粉絲");
    const row = page.getByRole("listitem").filter({ hasText: `${name}：新的課程` });
    await expect(row.getByText("已送出")).toBeVisible({ timeout: 15_000 });
    await expect(row).toContainText("2 位");
    await shot("sent");

    // 再寫一則時是空白的
    await page.getByRole("link", { name: "寫一則消息" }).click();
    await expect(page.getByLabel("內容", { exact: true })).toHaveValue("");
    await context.close();
  });
}
