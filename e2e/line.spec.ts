import { mkdirSync } from "node:fs";
import { expect } from "@playwright/test";
import { layoutProblems, mailLink, newEmail, sql, test } from "./helpers";
import { seedHeavyWorkspace, type Seed } from "./seed";

// 粉絲在活動頁選 LINE：手機看到按鈕，電腦看到 QR Code，兩邊都看得到可以手動輸入的代碼。

const SCREENS = "e2e-results/screens";
let seed: Seed;
test.beforeAll(async () => {
  mkdirSync(SCREENS, { recursive: true });
  seed = await seedHeavyWorkspace();
});

for (const [name, width, mobile] of [["320", 320, true], ["375", 375, true], ["desktop", 1100, false]] as const) {
  test(`用 LINE 領取（${name}）`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height: 740 }, hasTouch: mobile, isMobile: mobile, reducedMotion: "reduce", extraHTTPHeaders: { "cf-connecting-ip": `10.9.${width % 250}.${Math.floor(Math.random() * 250)}` } });
    const page = await context.newPage();
    for (const [slug, english] of [[seed.pages.line.slug, false], [seed.pages.lineDraw.slug, false], [seed.pages.lineEnglish.slug, true]] as const) {
      const shot = (step: string) => page.screenshot({ path: `${SCREENS}/line-${slug === seed.pages.line.slug ? "claim" : english ? "english" : "draw"}-${step}-${name}.png`, fullPage: true });
      await page.goto(`/p/${slug}`, { waitUntil: "networkidle" });
      if (slug === seed.pages.line.slug) await page.getByRole("button", { name: /選項1$/ }).click();
      const start = page.getByRole("button", { name: english ? "Get it on LINE" : /用 LINE (領取|參加)/ });
      await expect(start).toBeVisible();
      await shot("ask");
      expect.soft(await layoutProblems(page)).toEqual([]);
      await start.click();
      const open = page.locator(`a[href^="https://line.me/R/oaMessage/"]`);
      await expect(open).toHaveCount(1);
      await expect(page.getByRole("img", { name: /QR/ })).toHaveCount(mobile ? 0 : 1);
      await expect(open).toBeVisible({ visible: mobile });
      const code = (await page.locator(".fan-code").textContent())!;
      expect(code).toMatch(/^#[2-9A-HJKMNP-Z]{8}$/);
      expect(decodeURIComponent((await open.getAttribute("href"))!)).toContain(code);
      await shot("invite");
      expect.soft(await layoutProblems(page)).toEqual([]);
    }
    await context.close();
  });
}

test("用 Email 領完，可以順便加 LINE", async ({ page }) => {
  const email = newEmail("line");
  await page.goto(`/p/${seed.pages.line.slug}`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /選項1$/ }).click();
  await page.getByRole("button", { name: "改用 Email" }).click();
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByRole("checkbox").check();
  await page.getByRole("form").getByRole("button").first().click();
  const link = await mailLink(email, /./);
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 740 });
    if (width === 320) {
      await page.goto(link);
      await page.getByRole("button", { name: "確認並領取" }).click();
      await expect(page.getByText(/也想在 LINE 收到/)).toBeVisible();
      expect(decodeURIComponent((await page.locator('a[href^="https://line.me/"]').getAttribute("href"))!)).toContain("我是 li***@example.test");
    }
    await page.screenshot({ path: `${SCREENS}/line-offer-${width}.png`, fullPage: true });
    expect(await layoutProblems(page)).toEqual([]);
  }
});

test("改用 Email 也走得完，隨時能換回 LINE", async ({ page }) => {
  await page.goto(`/p/${seed.pages.lineDraw.slug}`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "改用 Email" }).click();
  await expect(page.getByRole("textbox", { name: "Email" })).toBeVisible();
  await page.getByRole("button", { name: "改用 LINE" }).click();
  await expect(page.getByRole("button", { name: "用 LINE 參加" })).toBeVisible();
  // 官方帳號中斷後，活動頁直接回到 Email
  await sql((db) => db.query("update public.channels set status = 'error' where id = (select line_channel_id from public.activity_pages where slug = $1)", [seed.pages.lineDraw.slug]));
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByRole("textbox", { name: "Email" })).toBeVisible();
  await expect(page.getByRole("button", { name: "改用 LINE" })).toHaveCount(0);
});
