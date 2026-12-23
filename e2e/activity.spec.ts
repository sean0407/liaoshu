import { expect } from "@playwright/test";
import { layoutProblems, mailLink, newEmail, newTenant, newUser, signInAs, test } from "./helpers";

// 從一句話做活動，到粉絲在手機上拿到禮物、進到名單，整條走一遍。AI 是假的（固定回同一份測驗）。

test.use({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true });
const SCREENS = "e2e-results/screens";

test("一句話做好活動，點字修改、填好空格後上線，粉絲走完拿到禮物", async ({ page, context, browser }) => {
  test.setTimeout(120_000);
  await signInAs(context, (await newTenant("小安咖啡")).userId);
  await page.goto("/app/pages/new");
  await page.getByLabel("或是自己說一句").fill("我教手沖咖啡，想讓粉絲測驗自己適合哪種豆子，測完送沖煮筆記");
  await page.getByRole("button", { name: "幫我寫好" }).click();
  await expect(page.getByText("草稿做好了")).toBeVisible();
  await expect(page).toHaveURL(/\/app\/pages\/[0-9a-f-]{36}$/);
  await page.screenshot({ path: `${SCREENS}/made-375.png`, fullPage: true });
  expect(await layoutProblems(page)).toEqual([]);

  // 請 AI 改一句，再手動改一句
  await page.getByRole("button", { name: /^修改開場白/ }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("請 AI 幫你改").fill("短一點");
  await sheet.getByRole("button", { name: "改改看" }).click();
  await expect(sheet.getByLabel("開場白")).toHaveValue("三題就知道你的豆子。");
  await page.screenshot({ path: `${SCREENS}/sheet-375.png` });
  expect(await layoutProblems(page)).toEqual([]);
  await sheet.getByRole("button", { name: "換上" }).click();

  // 沒填完不能上線
  await page.getByRole("button", { name: "儲存並上線" }).click();
  await expect(page.getByText("填好才能上線")).toBeVisible();
  await page.getByRole("button", { name: /折扣碼（在/ }).click();
  await sheet.getByRole("textbox").first().fill("點下面的按鈕打開筆記，結帳輸入 HELLO100 折 100 元。");
  await sheet.getByRole("button", { name: "換上" }).click();
  await page.getByRole("button", { name: /還沒有禮物連結/ }).click();
  await sheet.getByRole("textbox").first().fill("https://example.com/notes");
  await sheet.getByRole("button", { name: "換上" }).click();
  await page.getByRole("button", { name: "儲存並上線" }).click();
  await expect(page.getByText(/上線了/)).toBeVisible();
  const url = await page.evaluate(() => /https?:\/\/[^\s"<]+\/p\/[a-z0-9]+/.exec(document.body.innerText + document.documentElement.innerHTML)![0]);

  const phone = await browser.newContext({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true });
  const fan = await phone.newPage();
  await fan.goto(url);
  await expect(fan.getByText("三題就知道你的豆子。")).toBeVisible();
  await fan.getByRole("button", { name: "厚厚的可可味" }).click();
  await fan.getByRole("button", { name: "加牛奶" }).click();
  await expect(fan.getByText("深焙派")).toBeVisible();
  const email = newEmail("fan");
  await fan.getByRole("textbox", { name: "Email" }).fill(email);
  await fan.getByRole("checkbox").check();
  await fan.getByRole("form").getByRole("button").first().click();
  await fan.goto(await mailLink(email, /./));
  await fan.getByRole("button", { name: "確認並領取" }).click();
  await expect(fan.getByText("HELLO100")).toBeVisible();
  await phone.close();

  await page.goto("/app/fans");
  await expect(page.getByText(email)).toBeVisible();
});

test("AI 故障時用那句話照樣做得出來", async ({ page, context }) => {
  await signInAs(context, (await newTenant("小安咖啡")).userId);
  await page.goto("/app/pages/new");
  await page.getByLabel("或是自己說一句").fill("測試故障");
  await page.getByRole("button", { name: "幫我寫好" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "AI 剛剛沒有寫好" })).toBeVisible();
  await page.screenshot({ path: `${SCREENS}/ai-failed-375.png`, fullPage: true });
  await page.getByRole("button", { name: /^想辦什麼：/ }).click();
  await page.getByRole("button", { name: "一場抽獎", exact: true }).click();
  await page.getByRole("button", { name: /^送什麼：/ }).click();
  await page.getByLabel("自己寫一個").fill("人氣豆子組合");
  await page.getByRole("button", { name: "換上" }).click();
  await page.getByRole("button", { name: "做出草稿" }).click();
  await expect(page.getByRole("button", { name: /人氣豆子組合/ }).first()).toBeVisible();
});

for (const width of [320, 375]) {
  test(`新帳號從取名字到第一個活動上線（${width}）`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 740 });
    await signInAs(context, await newUser());
    const shot = async (name: string) => {
      expect.soft(await layoutProblems(page), name).toEqual([]);
      await page.screenshot({ path: `${SCREENS}/${name}-${width}.png`, fullPage: true });
    };
    await page.goto("/app");
    await expect(page).toHaveURL(/\/onboarding$/);
    await shot("onboarding");
    await page.getByLabel("品牌或帳號名稱").fill("小安美妝與她的秋冬限定保養聯名企劃");
    await page.getByRole("button", { name: "開始使用" }).click();
    await page.waitForURL("**/app/pages/new");
    await expect(page.getByRole("button", { name: "做出草稿" })).toBeVisible();
    await shot("first-new");

    // 先逛回總覽，只看得到下一步，不會是一整排 0
    await page.goto("/app");
    await expect(page.getByRole("img", { name: "完成 0／3 步" })).toBeVisible();
    await expect(page.getByText("本月用量")).toHaveCount(0);
    await shot("first-home");
    await page.getByRole("link", { name: "做第一個活動", exact: true }).click();

    await page.getByRole("button", { name: /^你是做什麼的：/ }).click();
    expect.soft(await layoutProblems(page), "自己寫身分").toEqual([]);
    await page.getByLabel(/^自己寫/).fill("秋冬限定保養品與香氛");
    await page.getByRole("button", { name: "換上" }).click();
    await page.getByRole("button", { name: /^想辦什麼：/ }).click();
    await page.getByRole("button", { name: "一份小禮物", exact: true }).click();
    await page.getByRole("button", { name: /^送什麼：/ }).click();
    await page.getByLabel(/^自己寫/).fill("保養順序整理表");
    await page.getByRole("button", { name: "換上" }).click();
    await shot("first-sentence");
    await page.getByLabel("禮物連結").fill("https://example.com/list");
    await page.getByRole("button", { name: "做出草稿" }).click();
    await expect(page.getByText("草稿做好了")).toBeVisible();
    await shot("first-ready");
    await page.getByRole("button", { name: "上線", exact: true }).click();
    await expect(page.getByText(/上線了/)).toBeVisible();
    await shot("first-live");
    await page.goto("/app");
    await expect(page.getByRole("heading", { name: "把活動連結放出去" })).toBeVisible();
    await expect(page.getByText("這個月的自動回覆")).toHaveCount(0);
    await shot("first-done");
  });
}
