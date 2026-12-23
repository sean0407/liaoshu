import { expect, type Page } from "@playwright/test";
import { layoutProblems, newTenant, signInAs, test } from "./helpers";
import { seedHeavyWorkspace } from "./seed";

// 手機上按得到、按了有反應、動畫夠短；模擬帳號與空白畫面能直接往下走（AC43、AC45、AC46）。

test.use({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true });

/** 這個按鈕的正中央有沒有被別的東西蓋住 */
const onTop = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).evaluate((el) => {
    const b = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
  });

test("編輯頁捲到中間時，儲存按鈕沒有被底部選單蓋住", async ({ page, context }) => {
  const seed = await seedHeavyWorkspace();
  await signInAs(context, seed.userId);
  for (const [path, name] of [
    [`/app/flows/${seed.flows[1]}`, "儲存流程"],
    [`/app/campaigns/${seed.campaigns[1]}`, null],
    [`/app/pages/${seed.pages.claim.id}`, null],
  ] as const) {
    await page.goto(path, { waitUntil: "networkidle" });
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight / 2));
    await page.waitForTimeout(100);
    const label = name ?? (await page.locator(".save-bar button").first().innerText());
    expect(await onTop(page, label), `${path}：${label}`).toBe(true);
  }
});

test("用鍵盤走過每一格，正在填的那格不會躲在儲存列或選單後面", async ({ page, context }) => {
  const seed = await seedHeavyWorkspace();
  await signInAs(context, seed.userId);
  await page.goto(`/app/campaigns/${seed.campaigns[1]}`, { waitUntil: "networkidle" });
  const hidden: string[] = [];
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    const problem = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body || el.closest(".save-bar, .main-nav") || el.classList.contains("sr-only")) return null;
      const b = el.getBoundingClientRect();
      const top = document.elementFromPoint(b.x + Math.min(b.width / 2, 100), b.y + Math.min(b.height, 40) / 2);
      return top?.closest(".save-bar, .main-nav") ? (el.id || el.textContent || el.tagName).slice(0, 40) : null;
    });
    if (problem) hidden.push(problem);
  }
  expect(hidden).toEqual([]);
});

test("還沒有帳號時一鍵建立模擬帳號，直接進到留言回覆的設定", async ({ page, context }) => {
  await signInAs(context, (await newTenant("小安手作")).userId);
  await page.goto("/app/campaigns", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "建立模擬帳號，開始設定" }).click();
  await page.waitForURL("**/app/campaigns/new");

  // 沒有活動也沒有流程：預設不說「已私訊」
  await expect(page.getByLabel(/^名稱/)).toBeVisible();
  const reply = page.locator("textarea, input").filter({ hasNot: page.locator("*") });
  const values = await reply.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value));
  expect(values).toContain("謝謝你的留言！");
  expect(values.some((v) => v.includes("私訊"))).toBe(false);

  // 自己改成說有私訊：畫面提醒，伺服器也不讓它啟用
  const index = values.indexOf("謝謝你的留言！");
  await reply.nth(index).fill("已私訊你囉");
  await expect(page.getByText(/這裡沒有設定私訊/)).toBeVisible();
  await page.getByLabel(/^名稱/).fill("測試");
  await page.getByLabel("關鍵字", { exact: true }).fill("+1");
  await page.getByRole("button", { name: "儲存並啟用" }).click();
  await expect(page.getByText(/還不能啟用：公開回覆說已經私訊了/)).toBeVisible();

  // 沒啟用成功時，填好的字都還在；改好再按一次，也只會有一組
  await expect(page.getByLabel(/^名稱/)).toHaveValue("測試");
  await reply.nth(index).fill("謝謝你的留言！");
  await page.getByRole("button", { name: "儲存並啟用" }).click();
  await page.waitForURL(/campaigns\/[0-9a-f-]{36}/);
  await page.goto("/app/campaigns");
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(1);
  expect(await layoutProblems(page)).toEqual([]);
});

test("新用戶的總覽只有一個主要按鈕", async ({ page, context }) => {
  await signInAs(context, (await newTenant("小安手作")).userId);
  await page.goto("/app", { waitUntil: "networkidle" });
  await expect(page.getByRole("main").locator(".btn-primary")).toHaveCount(1);
});

test("手機按鈕夠高，動畫不超過 0.3 秒；設定減少動態時不播", async ({ page, context }) => {
  const seed = await seedHeavyWorkspace();
  await signInAs(context, seed.userId);
  const longest = () =>
    page.evaluate(() => {
      const seconds = (v: string) => Math.max(...v.split(",").map((x) => parseFloat(x) * (x.includes("ms") ? 0.001 : 1)));
      return Math.max(
        ...[...document.querySelectorAll("body *")].flatMap((el) => {
          const s = getComputedStyle(el);
          // 載入中的佔位會一直慢慢閃，不算過場
          return el.classList.contains("skeleton") ? [0] : [seconds(s.transitionDuration), s.animationName === "none" ? 0 : seconds(s.animationDuration)];
        }),
      );
    });
  for (const path of ["/app", "/app/campaigns", "/app/pages/new", `/p/${seed.pages.claim.slug}`]) {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(path, { waitUntil: "networkidle" });
    expect(await longest(), path).toBeLessThanOrEqual(0.3);
    const low = await page.locator(".btn-primary:visible, .fan-button:visible").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height).filter((h) => h < 44));
    expect(low, path).toEqual([]);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);
    expect(moving, path).toBe(0);
  }
});

test("送出時按鈕馬上換成處理中", async ({ page, context }) => {
  await signInAs(context, (await newTenant("小安手作")).userId);
  await page.goto("/app/channels", { waitUntil: "networkidle" });
  await page.route("**/app/channels", async (route) => {
    if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 800));
    await route.continue();
  });
  await page.getByLabel("帳號名稱").fill("小安測試");
  await page.getByRole("button", { name: "建立模擬帳號" }).click();
  await expect(page.getByRole("button", { name: "處理中…" })).toBeDisabled({ timeout: 300 });
  await expect(page.getByRole("listitem").filter({ hasText: "小安測試" })).toBeVisible();
});

test("存檔失敗的原因就在按鈕旁邊，不用捲動就看得到", async ({ page, context }) => {
  const seed = await seedHeavyWorkspace();
  await signInAs(context, seed.userId);
  await page.goto(`/app/campaigns/${seed.campaigns[1]}`, { waitUntil: "networkidle" });
  await page.getByLabel(/^名稱/).fill("x".repeat(5));
  await page.locator(".save-bar button").first().click();
  await expect(page.locator(".save-bar [role=status], .save-bar [role=alert]").first()).toBeInViewport();
});

test("總覽的下一步跟著進度走，還沒開通的自動回覆不會掛在清單上", async ({ page, context }) => {
  const tenant = await newTenant("小安手作");
  await signInAs(context, tenant.userId);
  await page.goto("/app", { waitUntil: "networkidle" });
  await expect(page.getByRole("link", { name: "做第一個活動", exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByText("設定自動回覆")).toHaveCount(0);

  // 做了草稿還沒上線：下一步是把它上線，不是再做一個
  await page.goto("/app/pages/new", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "做出草稿" }).click();
  await page.waitForURL(/pages\/[0-9a-f-]{36}/);
  await page.goto("/app", { waitUntil: "networkidle" });
  await expect(page.getByText("把活動上線")).toBeVisible();
  await expect(page.getByRole("link", { name: "做第一個活動", exact: true })).toHaveCount(0);
});

test("平板寬度的方案比較看得到每個方案，不用左右捲", async ({ page, context }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await signInAs(context, (await newTenant("小安手作")).userId);
  for (const path of ["/app/settings/plan", "/pricing"]) {
    await page.goto(path, { waitUntil: "networkidle" });
    for (const name of ["免費版", "入門版", "專業版", "企業版"]) await expect(page.getByRole("heading", { name }).or(page.getByText(name, { exact: true })).filter({ visible: true }).first(), `${path} ${name}`).toBeVisible();
    expect(await layoutProblems(page), path).toEqual([]);
  }
});

test("每個主要功能的頁面最下面都有說明與客服", async ({ page, context }) => {
  await signInAs(context, (await newTenant("小安手作")).userId);
  for (const [path, topic] of [["/app", "start"], ["/app/pages", "start"], ["/app/inbox", "inbox"], ["/app/fans", "fans"], ["/app/broadcasts", "broadcasts"], ["/app/campaigns", "auto-reply"], ["/app/dm", "ai"], ["/app/channels", "line"], ["/app/settings", "account"], ["/app/settings/plan", "plan"]]) {
    await page.goto(path);
    const help = page.getByRole("navigation", { name: "說明與客服" });
    await expect(help.locator(`a[href="/help/${topic}"]`), path).toBeVisible();
    await expect(help.getByRole("link", { name: "寫信給客服" }), path).toHaveAttribute("href", "/help/contact");
  }
});
