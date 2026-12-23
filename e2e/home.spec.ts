import { expect, test } from "@playwright/test";
import { layoutProblems } from "./helpers";

// 首頁：點句子裡的字做活動、玩一次、在果園認識粉絲並只傳給一群人、拉粉絲人數看方案（AC66、AC67）

for (const width of [320, 375, 1280]) {
  test(`首頁不用說明就能玩一輪（${width}）`, async ({ browser }) => {
    const mobile = width < 768;
    const page = await browser.newPage({ viewport: { width, height: mobile ? 740 : 800 }, hasTouch: mobile, isMobile: mobile });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.goto("/", { waitUntil: "networkidle" });
    const phone = page.locator(".phone");
    await expect(phone.getByText("測測你是哪一種咖啡人")).toBeVisible();

    await page.getByRole("button", { name: /^你是做什麼的/ }).click();
    expect(await layoutProblems(page), "選身分").toEqual([]);
    await page.getByRole("button", { name: "做保養品的", exact: true }).click();
    await expect(phone.getByText("你的肌膚今天想要什麼")).toBeVisible();
    await page.getByRole("button", { name: /^送什麼/ }).click();
    expect(await layoutProblems(page), "選禮物").toEqual([]);
    await page.getByRole("button", { name: "試用包折扣碼", exact: true }).click();
    await expect(phone.getByText(/測完送你試用包折扣碼/)).toBeVisible();

    await phone.getByRole("button", { name: "還是出油" }).click();
    await phone.getByRole("button", { name: "拿張吸油面紙" }).click();
    await expect(phone.getByText("清爽型")).toBeVisible();
    await phone.getByRole("button", { name: /LINE/ }).first().click();

    // 玩過的人自己就是果園裡熟的那一顆
    await expect(page.getByRole("button", { name: "你，油肌" })).toBeVisible();
    await page.getByRole("button", { name: "小美，還不認識" }).click();
    expect(await layoutProblems(page), "問粉絲").toEqual([]);
    await page.getByRole("dialog", { name: "問小美" }).getByRole("button", { name: "有點緊繃" }).click();
    await page.getByRole("button", { name: "油肌 1", exact: true }).click();
    await page.getByRole("button", { name: "傳給這 1 位" }).click();
    await expect(page.getByText("收到了")).toHaveCount(1);
    await expect(page.getByText("控油凝露補貨了")).toBeVisible();
    expect(await layoutProblems(page), "傳送後").toEqual([]);

    const fans = page.getByRole("slider", { name: "你有幾位粉絲？" });
    await fans.fill("100");
    await expect(page.getByText("還沒開放")).toBeVisible();
    await fans.fill("0");
    await expect(page.getByText(/免費版 NT\$ 0/)).toBeVisible();
    expect(errors).toEqual([]);
    await page.close();
  });
}

test("首頁只用鍵盤也能換內容，按 Esc 會回到原本的字", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  const kind = page.getByRole("button", { name: /^想辦什麼/ });
  await kind.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(kind).toBeFocused();
  await expect(kind).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "一場抽獎", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(kind).toBeFocused();
  await expect(page.locator(".phone").getByText("抽 3 位送三包濾掛")).toBeVisible();
});

test("果園只用鍵盤也走得完；減少動態時不播動畫", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "小美，還不認識" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "問小美" }).getByRole("button").first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "小美，果酸" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "傳給這 1 位" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: "換你做一個" })).toBeFocused();
  // 打開問答後用 Tab 離開就關起來
  await page.getByRole("button", { name: /，還不認識$/ }).first().click();
  await page.getByRole("link", { name: "換你做一個" }).or(page.getByRole("slider")).first().focus();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length)).toBe(0);
});

test("首頁關掉 JavaScript 也讀得到那句話、活動內容與常見問題", async ({ browser }) => {
  const page = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveAccessibleName("我是賣咖啡的，想辦一個測驗，送粉絲沖煮筆記。");
  await expect(page.locator(".phone").getByText("測測你是哪一種咖啡人")).toBeVisible();
  await expect(page.locator(".faq summary").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "免費做這個活動" }).first()).toHaveAttribute("href", "/signup?make=coffee-quiz-0");
});
