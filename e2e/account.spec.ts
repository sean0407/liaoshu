import { createHmac, randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { seedHeavyWorkspace } from "./seed";
import { layoutProblems, mailHtml, mailLink, newEmail, newTenant, newUser, signInAs, sql, test } from "./helpers";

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
  // 忘記密碼的信被人加上活動代號也不理，不會跑去重新取名字
  await other.goto(`${await mailLink(email, /重設/)}&make=skin-quiz-1`);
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

for (const where of ["同一個瀏覽器", "換一個瀏覽器"]) {
  test(`首頁選好的活動，註冊後就是一份一樣的草稿（${where}打開驗證信）`, async ({ page, browser }) => {
    const email = newEmail();
    const password = `Aa-${randomUUID()}`;
    await page.goto("/", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /^你是做什麼的/ }).click();
    await page.getByRole("button", { name: "做保養品的", exact: true }).click();
    await page.getByRole("button", { name: /^送什麼/ }).click();
    await page.getByRole("button", { name: "試用包折扣碼", exact: true }).click();
    await page.getByRole("main").getByRole("link", { name: "免費做這個活動" }).click();
    await page.waitForURL("**/signup?make=skin-quiz-1");
    await expect(page.getByText("會幫你存成草稿")).toBeVisible();
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("密碼").fill(password);
    await page.getByRole("button", { name: "建立帳號" }).click();
    await expect(page.getByText(`請到 ${email} 收信`)).toBeVisible();

    const same = where === "同一個瀏覽器";
    const next = same ? page : await (await browser.newContext()).newPage();
    await next.goto(await mailLink(email, /驗證/));
    await next.getByRole("button", { name: "完成驗證" }).click();
    if (!same) {
      await next.waitForURL("**/reset-password?make=skin-quiz-1");
      await next.getByLabel("新密碼").fill(password);
      await next.getByLabel("再輸入一次").fill(password);
      await next.getByRole("button", { name: "設定新密碼" }).click();
    }
    await next.waitForURL("**/onboarding?make=skin-quiz-1");
    await next.getByLabel("品牌或帳號名稱").fill("小安的店");
    await next.getByRole("button", { name: "開始使用" }).click();
    await next.waitForURL(/\/app\/pages\/[0-9a-f-]{36}$/);
    const saved = await sql((db) => db.query("select title, status, content from public.activity_pages where id = $1", [next.url().split("/").pop()]));
    const { title, status, content } = saved.rows[0];
    expect({ title, status, theme: content.theme, organizer: content.organizer, gift: content.giftName, tags: content.results.map((r: { tag: string }) => r.tag) }).toEqual({ title: "你的肌膚今天想要什麼", status: "draft", theme: "berry", organizer: "小安的店", gift: "試用包折扣碼", tags: ["乾肌", "油肌"] });
  });
}

test("登入後才從首頁選活動：有工作區的直接接著做，還沒取名字的取完就是那份抽獎草稿", async ({ page, context }) => {
  const choose = async () => {
    await page.goto("/", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /^想辦什麼/ }).click();
    await page.getByRole("button", { name: "一場抽獎", exact: true }).click();
    await page.getByRole("main").getByRole("link", { name: "免費做這個活動" }).click();
  };
  await signInAs(context, await newUser());
  await choose();
  await page.waitForURL("**/onboarding?make=coffee-draw-0");
  await page.getByLabel("品牌或帳號名稱").fill("小安的店");
  await page.getByRole("button", { name: "開始使用" }).click();
  await page.waitForURL(/\/app\/pages\/[0-9a-f-]{36}$/);
  const saved = await sql((db) => db.query("select title, ends_at > now() as open, content from public.activity_pages where id = $1", [page.url().split("/").pop()]));
  expect(saved.rows[0]).toMatchObject({ title: "抽 3 位送三包濾掛", open: true, content: { kind: "draw", winners: 3, organizer: "小安的店" } });

  await choose();
  await page.waitForURL("**/app/pages/new?make=coffee-draw-0");
  await expect(page.getByRole("button", { name: "送什麼：三包濾掛" })).toBeVisible();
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

test("從 Instagram 的連結進來，逛過幾頁再註冊，也記得來源；全程不放 Cookie", async ({ page, context }) => {
  const email = newEmail();
  await page.goto("/online-draw?utm_source=ig");
  await page.getByRole("link", { name: "看免費方案的額度" }).first().click();
  await page.waitForURL("**/pricing");
  await page.getByRole("banner").getByRole("link", { name: "免費註冊" }).click();
  await page.waitForURL("**/signup");
  expect(await context.cookies()).toEqual([]);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("密碼").fill(`Aa-${randomUUID()}`);
  await page.getByRole("button", { name: "建立帳號" }).click();
  await expect(page.getByText(`請到 ${email} 收信`)).toBeVisible();
  const { rows } = await sql((db) => db.query("select source from accounts.users where email = $1", [email]));
  expect(rows).toEqual([{ source: "instagram" }]);
});

for (const width of [320, 375]) {
  test(`自己刪除帳號：密碼不對不會刪，刪完登不進去也收到信（${width}px）`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 740 });
    const who = await newTenant("名字很長的店".repeat(6));
    const password = `Aa-${randomUUID()}`;
    await sql((db) => db.query("update accounts.users set password_hash = accounts.hash_password($1) where id = $2", [password, who.userId]));
    await signInAs(context, who.userId);
    await page.goto("/app/settings");
    await page.getByText("我要刪除帳號").click();
    await expect(page.getByRole("link", { name: "粉絲名單" }).last()).toHaveAttribute("href", "/app/fans/export");
    await page.getByLabel("輸入登入密碼確認").fill("wrong");
    await page.getByRole("button", { name: "永久刪除帳號" }).click();
    await expect(page.getByText("密碼不正確")).toBeVisible();
    expect(await layoutProblems(page)).toEqual([]);
    await page.screenshot({ path: `e2e-results/screens/close-account-${width}.png`, fullPage: true });

    await page.getByLabel("輸入登入密碼確認").fill(password);
    await page.getByRole("button", { name: "永久刪除帳號" }).click();
    await page.waitForURL("**/account-closed");
    await expect(page.getByRole("heading", { name: "帳號已停用" })).toBeVisible();
    await page.goto("/app");
    await expect(page).toHaveURL(/\/login$/);
    await expect(async () => {
      expect(await mailHtml(who.email, /已經刪除/)).toContain("無法復原");
      const { rows } = await sql((db) => db.query("select (select count(*) from accounts.users where id = $1) + (select count(*) from workspaces where id = $2) as n", [who.userId, who.workspaceId]));
      expect(Number(rows[0].n)).toBe(0);
    }).toPass({ timeout: 15_000 });
  });
}

test("每一種資料都有的商家也刪得乾淨", async () => {
  const { userId, ws } = await seedHeavyWorkspace();
  await sql(async (db) => {
    await db.query("delete from public.platform_admins where user_id = $1", [userId]);
    // 沒有開始刪除的不會被刪
    expect((await db.query("select public.account_erase($1) as done", [userId])).rows).toEqual([{ done: false }]);
    await db.query("update accounts.users set closing_at = now() where id = $1", [userId]);
    expect((await db.query("select public.account_erase($1) as done", [userId])).rows).toEqual([{ done: true }]);
    await db.query("select public.account_forget($1)", [userId]);
    const { rows: tables } = await db.query("select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname in ('public', 'accounts') order by 1");
    for (const { name } of tables) {
      const { rows } = await db.query(`select count(*)::int as n from ${name} t where t::text like $1 or t::text like $2`, [`%${userId}%`, `%${ws}%`]);
      expect(rows[0].n, name).toBe(0);
    }
  });
});

/** 驗證 App：從畫面上的密鑰算出 6 位數 */
function appCode(secret: string, offset = 0) {
  const bits = [...secret.replace(/\s/g, "")].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offset));
  const digest = createHmac("sha1", key).update(counter).digest();
  return String((digest.readUInt32BE(digest[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

for (const width of [320, 375]) {
  test(`兩步驟驗證：管理員沒開啟進不了平台管理，開啟後要驗證碼才登得進來（${width}px）`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 740 });
    const who = await newTenant("名字很長的店".repeat(6));
    const password = `Aa-${randomUUID()}`;
    await sql(async (db) => {
      await db.query("update accounts.users set password_hash = accounts.hash_password($1) where id = $2", [password, who.userId]);
      await db.query("insert into public.platform_admins (user_id) values ($1)", [who.userId]);
    });
    const shot = async (name: string) => {
      await page.waitForTimeout(400); // 等展開與訊息的動畫跑完
      expect(await layoutProblems(page), name).toEqual([]);
      await page.screenshot({ path: `e2e-results/screens/two-step-${name}-${width}.png`, fullPage: true });
    };
    await signInAs(context, who.userId);
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/app\/settings#two-step$/);
    await expect(page.getByText("平台管理要先開啟兩步驟驗證才能進去")).toBeVisible();

    const section = page.getByRole("region", { name: "兩步驟驗證" });
    await section.getByText("開啟兩步驟驗證", { exact: true }).click();
    await section.getByLabel("先輸入登入密碼").fill("wrong");
    await section.getByRole("button", { name: "開始設定" }).click();
    await expect(section.getByText("密碼不正確")).toBeVisible();
    await section.getByLabel("先輸入登入密碼").fill(password);
    await section.getByRole("button", { name: "開始設定" }).click();
    await expect(section.getByRole("img", { name: "加入驗證 App 用的 QR Code" })).toBeVisible();
    const secret = (await section.locator("code").textContent())!;
    await shot("scan");
    await section.getByLabel("輸入驗證 App 顯示的 6 位數").fill("12345");
    await section.getByRole("button", { name: "確認並開啟" }).click();
    await expect(section.getByText("驗證碼不正確")).toBeVisible();
    await section.getByLabel("輸入驗證 App 顯示的 6 位數").fill(appCode(secret, -1));
    await section.getByRole("button", { name: "確認並開啟" }).click();
    await expect(section.getByText("請先存好備用碼")).toBeVisible();
    const codes = await section.getByRole("listitem").allTextContents();
    expect(codes).toHaveLength(10);
    await shot("codes");
    await section.getByRole("button", { name: "我存好了" }).click();
    await expect(section.getByText("備用碼還有 10 組")).toBeVisible();
    await expect(page.getByText("平台管理要先開啟")).toBeHidden();
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/admin$/);
    expect(await mailHtml(who.email, /已開啟兩步驟驗證/)).toContain("備用碼");

    // 重新登入：只有密碼還不算登入
    const signIn = async () => {
      await context.clearCookies();
      await page.goto("/login");
      await page.getByLabel("Email").fill(who.email);
      await page.getByLabel("密碼").fill(password);
      await page.getByRole("button", { name: "登入" }).click();
      await page.waitForURL("**/two-step");
    };
    await signIn();
    await page.goto("/app");
    await expect(page).toHaveURL(/\/login$/);
    await page.goto("/two-step");
    await page.getByLabel("6 位數或備用碼").fill("000000000");
    await page.getByRole("button", { name: "登入" }).click();
    await expect(page.getByText("驗證碼不正確")).toBeVisible();
    await shot("sign-in");
    await page.getByLabel("6 位數或備用碼").fill(appCode(secret));
    await page.getByRole("button", { name: "登入" }).click();
    await page.waitForURL("**/app");

    await signIn();
    await page.getByLabel("6 位數或備用碼").fill(codes[0]);
    await page.getByRole("button", { name: "登入" }).click();
    await page.waitForURL("**/app");

    await page.goto("/app/settings");
    await expect(section.getByText("備用碼還有 9 組")).toBeVisible();
    await section.getByText("關閉兩步驟驗證", { exact: true }).first().click();
    await shot("off");
    await section.getByLabel("先輸入登入密碼").fill(password);
    await section.getByLabel("驗證 App 的 6 位數，或一組備用碼").fill(codes[1]);
    await section.getByRole("button", { name: "關閉兩步驟驗證" }).click();
    await expect(section.getByText("開啟兩步驟驗證", { exact: true })).toBeVisible();
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/app\/settings#two-step$/);
  });
}
