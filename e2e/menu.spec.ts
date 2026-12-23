import { mkdirSync } from "node:fs";
import { expect } from "@playwright/test";
import { layoutProblems, newTenant, signInAs, test } from "./helpers";

// 新選單：每個功能從任何一頁最多按兩次就到；舊網址照樣能開，也標得出目前在哪一項（AC42）。

const SCREENS = "e2e-results/screens";
test.beforeAll(() => mkdirSync(SCREENS, { recursive: true }));

const PLACES: [section: string, tab: string | null, path: string][] = [
  ["總覽", null, "/app"],
  ["活動", null, "/app/pages"],
  ["收件匣", null, "/app/inbox"],
  ["粉絲", "粉絲名單", "/app/fans"],
  ["粉絲", "私訊名單", "/app/contacts"],
  ["粉絲", "發消息", "/app/broadcasts"],
  ["自動回覆", "留言回覆", "/app/campaigns"],
  ["自動回覆", "私訊與 AI", "/app/dm"],
  ["自動回覆", "私訊流程", "/app/flows"],
  ["自動回覆", "模擬測試", "/app/simulator"],
  ["設定", "社群帳號", "/app/channels"],
  ["設定", "一般", "/app/settings"],
  ["設定", "方案", "/app/settings/plan"],
];

for (const [name, width] of [["320", 320], ["375", 375], ["desktop", 1200]] as const) {
  test(`選單兩下就到每個功能（${name}）`, async ({ browser }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext({ viewport: { width, height: 740 }, hasTouch: width < 768, isMobile: width < 768 });
    await signInAs(context, (await newTenant("小安手作")).userId);
    const page = await context.newPage();
    const section = (label: string) => (label === "設定" ? page.getByRole("link", { name: "設定", exact: true }) : page.getByRole("navigation", { name: "主選單" }).getByRole("link", { name: label, exact: true }));

    // 舊網址直接打開：主選單與分頁都標在對的位置，五項都完整看得到
    for (const [label, tab, path] of PLACES) {
      expect((await page.goto(path))?.status(), path).toBe(200);
      // 停在這一項底下的其他分頁時是 true，剛好是這一頁才是 page
      await expect(section(label), path).toHaveAttribute("aria-current", PLACES.find((place) => place[0] === label)![2] === path ? "page" : "true");
      if (tab) await expect(page.locator(".tabs").getByRole("link", { name: tab, exact: true })).toHaveAttribute("aria-current", "page");
      for (const item of await page.getByRole("navigation", { name: "主選單" }).getByRole("link").all()) await expect(item).toBeInViewport({ ratio: 1 });
      for (const item of await page.locator(".tabs a").all()) await expect(item).toBeInViewport({ ratio: 1 });
      expect.soft(await layoutProblems(page), path).toEqual([]);
    }
    await page.screenshot({ path: `${SCREENS}/menu-${name}.png` });

    // 從最深的一頁出發，用按的走一圈
    await page.goto("/app/channels/line", { waitUntil: "networkidle" });
    for (const [label, tab, path] of PLACES) {
      await section(label).click();
      if (tab) await page.locator(".tabs").getByRole("link", { name: tab, exact: true }).click();
      await page.waitForURL(`**${path}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    }
    await context.close();
  });
}

test("手機可以登出", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true });
  await signInAs(context, (await newTenant("小安手作")).userId);
  const page = await context.newPage();
  await page.goto("/app/settings", { waitUntil: "networkidle" });
  await page.getByRole("main").getByRole("button", { name: "登出" }).click();
  await page.waitForURL("**/login");
  await page.goto("/app");
  await page.waitForURL("**/login**");
  await context.close();
});
