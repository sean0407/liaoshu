import { mkdirSync } from "node:fs";
import { expect } from "@playwright/test";
import { layoutProblems, newTenant, signInAs, sql, test } from "./helpers";

// AI 先擬草稿、真人確認後送出，留著下次用；一鍵暫停全部 AI（AC15、AC16、AC19）。AI 是假的。

const SCREENS = "e2e-results/screens";
test.beforeAll(() => mkdirSync(SCREENS, { recursive: true }));

for (const [name, width] of [["320", 320], ["375", 375], ["desktop", 1200]] as const) {
  test(`草稿、確認、學習與暫停（${name}）`, async ({ page, context }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 800 });
    const { userId, workspaceId } = await newTenant("小安手作");
    await signInAs(context, userId);
    const shot = async (step: string) => {
      expect.soft(await layoutProblems(page), step).toEqual([]);
      await page.screenshot({ path: `${SCREENS}/ai-${step}-${name}.png`, fullPage: true });
    };
    const { rows } = await sql((db) => db.query("select id from public.channels where workspace_id = $1 and mode = 'simulated' and platform = 'instagram'", [workspaceId]));
    const channel = rows[0]?.id ?? (await sql((db) => db.query("insert into public.channels (workspace_id, platform, mode, external_id, name) values ($1, 'instagram', 'simulated', 'sim_' || gen_random_uuid(), '小安手作') returning id", [workspaceId]))).rows[0].id;

    // 選「先擬草稿」
    await page.goto("/app/dm", { waitUntil: "networkidle" });
    await page.getByRole("radio", { name: /先擬草稿/ }).check();
    await page.getByRole("textbox", { name: "商家資料" }).fill("每天 10:00 開門");
    await page.getByRole("button", { name: /^儲存 AI 設定/ }).click();
    await expect(page.getByText(/已儲存|已更新/).first()).toBeVisible();
    await shot("settings");

    // 問一句試試看：說要找真人時不用 AI 也知道結果
    await page.getByLabel("扮粉絲問一句").fill("我要找真人客服");
    await page.getByRole("button", { name: "問", exact: true }).click();
    await expect(page.getByText(/會告訴粉絲已經通知真人/)).toBeVisible();
    await shot("try");

    const ask = (text: string, user: string) =>
      sql(async (db) => {
        const { rows: c } = await db.query("insert into public.contacts (workspace_id, channel_id, external_user_id, username, last_inbound_at) values ($1, $2, $3, $3, now()) returning id", [workspaceId, channel, user]);
        await db.query("insert into public.messages (workspace_id, channel_id, contact_id, direction, kind, body, source, status, external_id) values ($1, $2, $3, 'in', 'dm', $4, 'user', 'received', gen_random_uuid()::text)", [workspaceId, channel, c[0].id, text]);
        await db.query("select public.save_ai_draft($1, $2, $3, now(), $4, 'mode', null)", [c[0].id, `m-${user}`, text, "我們每天 10 點開門。"]);
        return c[0].id as string;
      });
    const fan = await ask("請問幾點開門？", "fan_a");
    await page.goto(`/app/inbox?c=${fan}`, { waitUntil: "networkidle" });
    const box = page.getByRole("textbox", { name: "AI 擬好的回覆" });
    await expect(box).toHaveValue("我們每天 10 點開門。");
    await shot("draft");
    await box.fill("我們每天早上 10 點開門，歡迎來玩！");
    await page.getByRole("checkbox", { name: /也這樣回答/ }).check();
    await page.getByRole("button", { name: "送出" }).click();
    await expect(page.getByText("真人回覆").first()).toBeVisible();
    await expect(page.getByRole("textbox", { name: "回覆內容" })).toHaveValue("");
    await shot("sent");

    // 沒改就送出：標成 AI 擬稿
    const second = await ask("週末有開嗎？", "fan_b");
    await page.goto(`/app/inbox?c=${second}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "送出" }).click();
    await expect(page.getByText("AI 擬稿，真人確認").first()).toBeVisible();
    // 不用這則
    const third = await ask("可以帶狗嗎？", "fan_c");
    await page.goto(`/app/inbox?c=${third}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "不用這則" }).click();
    await expect(page.getByRole("textbox", { name: "回覆內容" })).toHaveValue("");

    // 一鍵暫停與恢復
    await page.goto("/app/inbox", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "暫停全部 AI" }).click();
    await expect(page.getByText("AI 已全部暫停", { exact: false })).toBeVisible();
    await shot("paused");
    await page.getByRole("button", { name: "恢復 AI" }).click();
    await expect(page.getByRole("button", { name: "暫停全部 AI" })).toBeVisible();

    // 確認過的回答看得到、刪得掉
    await page.goto("/app/dm", { waitUntil: "networkidle" });
    await page.getByText("你確認過的 1 則回答").click();
    await expect(page.getByText("我們每天早上 10 點開門，歡迎來玩！")).toBeVisible();
    await shot("learned");
    page.on("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "刪除", exact: true }).last().click();
    await expect(page.getByText("我們每天早上 10 點開門，歡迎來玩！")).toHaveCount(0);
  });
}
