import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { mailLink, newEmail, sql, test } from "./helpers";

test("註冊、驗證信箱、建立工作區、登出、忘記密碼、用新密碼登入", async ({ page, browser }) => {
  const [email, password, next] = [newEmail(), `Aa-${randomUUID()}`, `Bb-${randomUUID()}`];
  await page.goto("/signup");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("密碼").fill(password);
  await page.getByRole("button", { name: "建立帳號" }).click();
  await expect(page.getByText(`請到 ${email} 收信`)).toBeVisible();

  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("密碼").fill(password);
  await page.getByRole("button", { name: "登入" }).click();
  await expect(page.getByText("要先點驗證信裡的連結")).toBeVisible();

  const verify = await mailLink(email, /驗證/);
  await page.goto(verify);
  await page.getByRole("button", { name: "完成驗證" }).click();
  await page.waitForURL("**/onboarding");
  await page.getByLabel("品牌或帳號名稱").fill("小安美妝");
  await page.getByRole("button", { name: "開始使用" }).click();
  // 取好名字就直接開始做第一個活動
  await page.waitForURL("**/app/pages/new");
  await expect(page.getByText("小安美妝").first()).toBeVisible();
  // 已登入的人打開登入頁會直接進後台
  await page.goto("/login");
  await expect(page).toHaveURL(/\/app$/);

  await page.getByRole("button", { name: "登出" }).first().click();
  await page.waitForURL("**/login");
  await page.goto("/app");
  await expect(page).toHaveURL(/\/login$/);

  // 忘記密碼可以換一個瀏覽器完成
  await sql((db) => db.query("delete from public.rate_limits where key like 'account-mail-minute:%'"));
  await page.getByRole("link", { name: "忘記密碼？" }).click();
  await page.waitForURL("**/forgot-password");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "寄出重設密碼信" }).click();
  await expect(page.getByText("我們會寄出重設密碼的信")).toBeVisible();
  const other = await (await browser.newContext()).newPage();
  await other.goto(await mailLink(email, /重設/));
  await other.getByRole("button", { name: "繼續設定新密碼" }).click();
  await other.waitForURL("**/reset-password");
  await other.getByLabel("新密碼").fill(next);
  await other.getByLabel("再輸入一次").fill(next);
  await other.getByRole("button", { name: "設定新密碼" }).click();
  await other.waitForURL("**/app");
  await other.goto("/reset-password");
  await expect(other.getByText("連結已經失效或用過了")).toBeVisible();

  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("密碼").fill(password);
  await page.getByRole("button", { name: "登入" }).click();
  await expect(page.getByText("Email 或密碼不正確")).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue(email); // 失敗時不用重打 Email
  await page.getByLabel("密碼").fill(next);
  await page.getByRole("button", { name: "登入" }).click();
  await page.waitForURL("**/app");
  // 用過的驗證信不能再用
  await page.goto(verify);
  await page.getByRole("button", { name: "完成驗證" }).click();
  await expect(page.getByText("這個連結已經失效或用過了")).toBeVisible();
});

test("別人先用你的信箱註冊，你完成驗證時要自己設定密碼", async ({ page, browser }) => {
  const email = newEmail();
  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto("/signup");
  await stranger.getByLabel("Email").fill(email);
  await stranger.getByLabel("密碼").fill(`Aa-${randomUUID()}`);
  await stranger.getByRole("button", { name: "建立帳號" }).click();
  await expect(stranger.getByText(`請到 ${email} 收信`)).toBeVisible();
  await page.goto(await mailLink(email, /驗證/));
  await page.getByRole("button", { name: "完成驗證" }).click();
  await page.waitForURL("**/reset-password");
  await expect(page.getByText(`替 ${email} 設定新密碼`)).toBeVisible();
});
