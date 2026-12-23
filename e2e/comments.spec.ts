import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { layoutProblems, mailLink, newEmail, newTenant, signInAs, sql, test } from "./helpers";

// 從活動頁設定留言回覆、用模擬帳號留言、看留言紀錄；粉絲從私訊的一次性連結進來後，名單上看得到他的 Instagram。

test.use({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true });
const SCREENS = "e2e-results/screens";

test("留言就私訊活動頁，粉絲留下信箱後接回同一個 Instagram 帳號", async ({ page, context, browser }) => {
  test.setTimeout(120_000);
  const { userId, workspaceId } = await newTenant("小安咖啡");
  await signInAs(context, userId);
  const slug = randomBytes(6).toString("hex");
  const content = { kind: "claim", theme: "leaf", organizer: "小安咖啡", intro: "留下信箱，沖煮筆記馬上寄給你。", questions: [], results: [], rules: "", winners: 1, giftName: "沖煮筆記", thanks: "點下面打開。", giftUrl: "https://example.com/notes" };
  const pageId = await sql(async (db) => {
    await db.query("insert into public.channels (workspace_id, platform, mode, external_id, name) values ($1, 'instagram', 'simulated', $2, '小安的 IG')", [workspaceId, `sim_${randomUUID()}`]);
    return (await db.query("insert into public.activity_pages (workspace_id, slug, title, status, content) values ($1, $2, '免費領沖煮筆記', 'live', $3) returning id", [workspaceId, slug, content])).rows[0].id as string;
  });

  await page.goto(`/app/pages/${pageId}`);
  await page.getByRole("link", { name: "有人留言就私訊這個活動" }).click();
  await expect(page.getByRole("button", { name: "私訊送什麼：免費領沖煮筆記" })).toBeVisible();
  await page.getByLabel(/^名稱/).fill("留言領筆記");
  await page.getByRole("button", { name: /^哪些貼文/ }).click();
  await page.getByRole("button", { name: "指定貼文", exact: true }).click();
  await page.getByText("模擬貼文 1").click();
  await page.getByLabel("關鍵字", { exact: true }).fill("筆記");
  await page.getByLabel("關鍵字", { exact: true }).press("Enter");
  await expect(page.getByPlaceholder(/謝謝你的留言！「免費領沖煮筆記」在這裡/)).toBeVisible();
  await page.screenshot({ path: `${SCREENS}/reply-editor-375.png`, fullPage: true });
  expect(await layoutProblems(page)).toEqual([]);
  await page.getByRole("button", { name: "儲存並啟用" }).click();
  await expect(page.getByText("已儲存並啟用。")).toBeVisible();

  await page.goto("/app/simulator");
  await page.getByLabel("在貼文底下留言").fill("我要筆記");
  await page.getByRole("button", { name: "送出留言" }).click();
  await expect(page.getByRole("link", { name: "打開活動" })).toHaveAttribute("href", new RegExp(`/p/${slug}$`));

  await page.goto("/app/campaigns/comments");
  await expect(page.getByText("我要筆記")).toBeVisible();
  await expect(page.getByText("私訊：已送出（模擬）")).toBeVisible();
  await page.screenshot({ path: `${SCREENS}/comments-flow-375.png`, fullPage: true });

  // 模擬帳號不會真的送出私訊，這裡補上真實帳號送出時建立的一次性連結
  const token = randomBytes(24).toString("base64url");
  await sql((db) =>
    db.query("insert into public.contact_links (workspace_id, contact_id, page_id, token_hash) select workspace_id, id, $2, $3 from public.contacts where workspace_id = $1", [workspaceId, pageId, createHash("sha256").update(token).digest("hex")]),
  );
  const open = async () => {
    const phone = await browser.newContext({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true });
    const fan = await phone.newPage();
    await fan.goto(`/p/${slug}?from=${token}`);
    return { phone, fan };
  };
  const first = await open();
  await expect(first.fan.getByText("你是從 Instagram 私訊過來的")).toBeVisible();
  await expect(first.fan).toHaveURL(new RegExp(`/p/${slug}$`));
  await first.fan.waitForLoadState("networkidle");
  await expect(first.fan).toHaveURL(new RegExp(`/p/${slug}$`));
  // 重新整理後還記得；收到轉傳連結的另一個人不會被當成同一位
  await first.fan.reload();
  await expect(first.fan.getByText("你是從 Instagram 私訊過來的")).toBeVisible();
  expect(await layoutProblems(first.fan)).toEqual([]);
  await first.fan.screenshot({ path: `${SCREENS}/p-linked-375.png`, fullPage: true });
  const second = await open();
  await expect(second.fan).toHaveURL(new RegExp(`/p/${slug}$`));
  await second.fan.waitForLoadState("networkidle");
  await expect(second.fan.getByText("你是從 Instagram 私訊過來的")).toHaveCount(0);
  await second.phone.close();

  // 提示寫出是哪個帳號，不是自己的可以拿掉
  await expect(first.fan.getByText(/（@.+）/)).toBeVisible();
  await first.fan.getByRole("button", { name: "這不是我的帳號" }).click();
  await expect(first.fan.getByText("你是從 Instagram 私訊過來的")).toHaveCount(0);
  await first.fan.reload();

  const email = newEmail("fan");
  await first.fan.getByRole("textbox", { name: "Email" }).fill(email);
  await first.fan.getByRole("checkbox").check();
  await first.fan.getByRole("button", { name: "寄給我" }).click();
  await first.fan.goto(await mailLink(email, /./));
  await first.fan.getByRole("button", { name: "確認並領取" }).click();
  await expect(first.fan.getByText("點下面打開。")).toBeVisible();
  await first.phone.close();

  await page.goto("/app/fans");
  await expect(page.getByText(email)).toBeVisible();
  await expect(page.getByRole("link", { name: /^Instagram：/ })).toBeVisible();
  await page.screenshot({ path: `${SCREENS}/fans-linked-375.png`, fullPage: true });
});
