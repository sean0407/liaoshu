import { mkdirSync } from "node:fs";
import { expect } from "@playwright/test";
import { layoutProblems, mailLink, newEmail, newTenant, sql, test } from "./helpers";

// 粉絲自己查看、更正、停止聯絡與刪除資料：輸入信箱、從信裡打開連結、逐項操作（AC22）。

const SCREENS = "e2e-results/screens";
const LONG = "台北市信義區一個名字非常非常長的路段一百二十三巷四十五弄六十七號八樓之九工作室";
test.beforeAll(() => mkdirSync(SCREENS, { recursive: true }));

for (const [name, width] of [["320", 320], ["375", 375], ["desktop", 1200]] as const) {
  test(`我的資料（${name}）`, async ({ browser }) => {
    const email = newEmail(`fan-with-a-rather-long-address-${name}`);
    const shops = [await newTenant(`${LONG}的手作保養品`), await newTenant("小安手作")];
    await sql(async (db) => {
      for (const { workspaceId } of shops) {
        const one = async (text: string, values: unknown[]) => (await db.query<{ id: string }>(`${text} returning id`, values)).rows[0].id;
        const page = await one("insert into public.activity_pages (workspace_id, slug, title, content) values ($1, substr(replace(gen_random_uuid()::text, '-', ''), 1, 12), $2, '{}')", [workspaceId, `秋冬保養完整整理表免費索取${LONG}`]);
        const person = await one("insert into public.people (workspace_id, display_name, tags, first_reachable_at) values ($1, $2, $3, now())", [workspaceId, LONG, ["油肌", LONG.slice(0, 30)]]);
        await db.query("insert into public.contact_points (workspace_id, person_id, kind, value, value_key, verified_at) values ($1, $2, 'email', $3, $3, now())", [workspaceId, person, email]);
        await db.query("insert into public.page_entries (workspace_id, page_id, person_id, email, email_key, answers, consent_text, token_hash, confirmed_at) values ($1, $2, $3, $4, $4, $5, $6, gen_random_uuid()::text, now())", [
          workspaceId, page, person, email, JSON.stringify([1, 2, 3].map((n) => ({ question: `第 ${n} 題：${LONG}？`, answer: LONG }))), `我同意${LONG}用這個 Email 寄送活動內容與後續消息。`,
        ]);
        const channel = await one("insert into public.channels (workspace_id, platform, mode, status, external_id, name) values ($1, 'instagram', 'simulated', 'connected', gen_random_uuid()::text, '帳號')", [workspaceId]);
        const contact = await one("insert into public.contacts (workspace_id, channel_id, external_user_id, username, phone, person_id, fields) values ($1, $2, gen_random_uuid()::text, $3, '0912345678', $4, $5)", [workspaceId, channel, "a_very_long_instagram_username_30", person, JSON.stringify({ 寄送地址: LONG })]);
        await db.query("insert into public.messages (workspace_id, channel_id, contact_id, direction, kind, body, source, status) values ($1, $2, $3, 'in', 'dm', $4, 'user', 'received')", [workspaceId, channel, contact, "這個禮拜會到貨嗎"]);
      }
    });

    const context = await browser.newContext({ viewport: { width, height: 740 }, hasTouch: width < 768, isMobile: width < 768, locale: "zh-TW" });
    const page = await context.newPage();
    const shot = async (step: string) => {
      expect.soft(await layoutProblems(page), step).toEqual([]);
      await page.screenshot({ path: `${SCREENS}/me-${step}-${name}.png`, fullPage: true });
    };

    await page.goto("/me");
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "寄連結給我" }).click();
    await expect(page.getByRole("status")).toContainText(email);
    await shot("sent");

    const link = await mailLink(email, /查看或刪除你的資料/, /https?:\/\/\S+\/me#\S+/);
    await page.goto("about:blank");
    await page.goto(link);
    const small = page.getByRole("region", { name: "小安手作" });
    await expect(small.getByText("a_very_long_instagram_username_30")).toBeVisible();
    await expect(page.getByRole("region")).toHaveCount(2);
    await shot("records");

    await small.getByLabel("名字").fill("小美");
    await small.getByRole("button", { name: "儲存" }).click();
    await expect(small.getByText("已儲存")).toBeVisible();
    const file = page.waitForEvent("download");
    await small.getByRole("button", { name: "下載這份資料" }).click();
    expect((await file).suggestedFilename()).toBe("我的資料.txt");
    page.on("dialog", (dialog) => dialog.accept());
    await small.getByRole("button", { name: "不要再聯絡我" }).click();
    await expect(small.getByText("已經停止")).toBeVisible();
    await small.getByRole("button", { name: "刪除我的資料" }).click();
    await expect(page.getByText("小安手作手上和你有關的資料已經刪除了")).toBeVisible();
    await shot("removed");
    const left = await sql(async (db) => (await db.query("select workspace_id from public.contact_points where value = $1", [email])).rows);
    expect(left).toEqual([{ workspace_id: shops[0].workspaceId }]);

    // 連結壞掉時說明原因，並能重新拿
    await page.goto("about:blank");
    await page.goto(`${link.slice(0, -6)}abcdef`);
    await expect(page.getByText("這個連結已經過期或不完整")).toBeVisible();
    await shot("expired");
    await page.getByRole("button", { name: "重新拿連結" }).click();
    await expect(page.getByLabel("Email")).toBeVisible();
    await context.close();
  });
}
