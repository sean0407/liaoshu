import { mkdirSync, writeFileSync } from "node:fs";
import { expect, type Locator, type Page } from "@playwright/test";
import { layoutProblems, newTenant, newUser, signInAs, sql, test } from "./helpers";

// 五個主要任務：從登入後的第一個畫面走到做完，記下按了幾次、打了幾格、要不要先捲動才找得到。
// 紀錄與截圖存在 e2e-results/tasks，用來比較改版前後（AC41、AC43、AC63）。
// keyboard 那一組完全不用滑鼠，每一步都從目前的位置按 Tab 走過去（AC55）。

const OUT = `e2e-results/tasks${process.env.TASKS_LABEL ? `-${process.env.TASKS_LABEL}` : ""}`;
test.beforeAll(() => mkdirSync(OUT, { recursive: true }));

/** 只用鍵盤走到這個元件。單選題要先走到那一組，再用方向鍵選。回傳按了幾下。 */
async function focusByKeyboard(page: Page, target: Locator): Promise<number> {
  const element = (await target.elementHandle())!;
  // 看得見的那一塊有沒有外框：藏起來的單選鈕看外層的卡片，標籤輸入框看外層的欄位
  const look = () =>
    element.evaluate((el) => {
      const goal = (el.matches("a, button, input, select, textarea, summary, [tabindex]") ? el : (el.closest("label")?.control ?? el.closest("a, button, summary"))) as HTMLInputElement;
      const now = document.activeElement as HTMLInputElement | null;
      const box = goal.getBoundingClientRect().width <= 1 ? goal.closest("label")! : (goal.parentElement?.closest(".field") ?? goal);
      const style = getComputedStyle(box);
      const ring = style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0;
      const at = now === goal ? "here" : goal.type === "radio" && now?.type === "radio" && now.name === goal.name ? "group" : "away";
      return { at, ring };
    });
  // 一開始就停在這裡時先離開，才比得出差別
  if ((await look()).at === "here") await page.keyboard.press("Tab");
  expect((await look()).ring, `${target} 沒有焦點時不該有外框`).toBe(false);
  for (let presses = 0; presses < 240; presses += 1) {
    const { at, ring } = await look();
    if (at === "here") {
      expect(ring, `${target} 有焦點時看不出來`).toBe(true);
      return presses;
    }
    await page.keyboard.press(at === "group" ? "ArrowDown" : "Tab");
  }
  throw new Error(`只用鍵盤走不到 ${target}`);
}

function recorder(page: Page, task: string, size: string) {
  const steps: { at: string; step: string; kind: "tap" | "type"; hidden: boolean }[] = [];
  const noise: string[] = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && noise.push(`${m.type()}: ${m.text()}`));
  page.on("pageerror", (e) => noise.push(`pageerror: ${e.message}`));
  page.on("response", (r) => r.status() >= 400 && noise.push(`${r.status()} ${new URL(r.url()).pathname}`));
  const act = async (kind: "tap" | "type", step: string, target: Locator, run: () => Promise<unknown>) => {
    await expect(target).toBeVisible();
    // 不在畫面裡就是要先捲動才找得到
    const hidden = await target.evaluate((el) => {
      const b = el.getBoundingClientRect();
      return b.left < 0 || b.right > innerWidth + 1 || b.top < 0 || b.top > innerHeight - 20;
    });
    steps.push({ at: new Date().toISOString(), step, kind, hidden });
    await run();
    await page.screenshot({ path: `${OUT}/${task}-${size}-${String(steps.length).padStart(2, "0")}.png` });
  };
  const keyboard = size === "keyboard";
  const press = async (target: Locator) => {
    await focusByKeyboard(page, target);
    // 單選題走到就選好了
    if (!(await page.evaluate(() => (document.activeElement as HTMLInputElement).type === "radio" && (document.activeElement as HTMLInputElement).checked))) await page.keyboard.press("Enter");
  };
  const write = async (target: Locator, text: string) => {
    await focusByKeyboard(page, target);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(text);
  };
  return {
    tap: (step: string, target: Locator) => act("tap", step, target, () => (keyboard ? press(target) : target.click())),
    type: (step: string, target: Locator, text: string) => act("type", step, target, () => (keyboard ? write(target, text) : target.fill(text))),
    choose: (step: string, target: Locator, value: Parameters<Locator["selectOption"]>[0]) => act("tap", step, target, () => target.selectOption(value)),
    async done() {
      await page.screenshot({ path: `${OUT}/${task}-${size}-end.png`, fullPage: true });
      const count = (kind: string) => steps.filter((s) => s.kind === kind).length;
      const summary = { task, size, taps: count("tap"), typed: count("type"), hidden: steps.filter((s) => s.hidden).map((s) => s.step), noise, layout: await layoutProblems(page), steps };
      writeFileSync(`${OUT}/${task}-${size}.json`, JSON.stringify(summary, null, 2));
      console.log(`${task}（${size}）按 ${summary.taps} 次、打字 ${summary.typed} 格、要先捲動 ${summary.hidden.length} 次${noise.length ? `、訊息 ${noise.length}` : ""}`);
      expect.soft(noise, "主控台與網路沒有錯誤").toEqual([]);
      expect.soft(summary.layout).toEqual([]);
      return summary;
    },
  };
}

const menu = (page: Page, name: string) => page.getByRole("navigation", { name: "主選單" }).getByRole("link", { name, exact: true });
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });

for (const [size, width, height] of [["375", 375, 740], ["desktop", 1280, 800], ["keyboard", 1280, 800]] as const) {
  test.describe(size, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 768, isMobile: width < 768 });

    test("做活動並上線", async ({ page, context }) => {
      await signInAs(context, await newUser());
      await page.goto("/app", { waitUntil: "networkidle" });
      const r = recorder(page, "1-activity", size);
      await r.type("取品牌名稱", page.getByLabel("品牌或帳號名稱"), "小安美妝");
      await r.tap("開始使用", button(page, "開始使用"));
      await page.waitForURL("**/app/pages/new");
      await r.tap("選限時領取", page.getByText("限時領取", { exact: true }));
      await r.type("主題", page.getByLabel("主題"), "秋冬保養");
      await r.type("送什麼", page.getByLabel("送什麼", { exact: true }), "保養順序整理表");
      await r.type("禮物連結", page.getByLabel("禮物連結"), "https://example.com/list");
      await r.tap("做出草稿", button(page, "做出草稿"));
      await r.tap("上線", page.getByRole("button", { name: "上線", exact: true }));
      await expect(page.getByText(/上線了/)).toBeVisible();
      await r.done();
    });

    test("回覆粉絲", async ({ page, context }) => {
      const { userId, workspaceId } = await newTenant("小安手作");
      await signInAs(context, userId);
      await sql(async (db) => {
        const channel = (await db.query("insert into public.channels (workspace_id, platform, mode, external_id, name) values ($1, 'instagram', 'simulated', 'sim_' || gen_random_uuid(), '小安手作') returning id", [workspaceId])).rows[0].id;
        const contact = (await db.query("insert into public.contacts (workspace_id, channel_id, external_user_id, username, last_inbound_at) values ($1, $2, 'amy', 'amy', now()) returning id", [workspaceId, channel])).rows[0].id;
        await db.query("insert into public.messages (workspace_id, channel_id, contact_id, direction, kind, body, source, status, external_id) values ($1, $2, $3, 'in', 'dm', '請問還有名額嗎？', 'user', 'received', gen_random_uuid()::text)", [workspaceId, channel, contact]);
        await db.query("select public.mark_waiting($1, 'message', now())", [contact]);
      });
      await page.goto("/app", { waitUntil: "networkidle" });
      const r = recorder(page, "2-reply", size);
      await r.tap("首頁提醒", page.getByRole("link", { name: /粉絲在等你回覆/ }));
      await r.tap("打開對話", page.getByRole("region", { name: "對話清單" }).getByRole("link", { name: /amy/ }));
      await r.type("回覆內容", page.getByRole("textbox", { name: "回覆內容" }), "還有喔，幫你留一個！");
      await r.tap("送出", button(page, "送出"));
      await expect(page.getByText("已送出。")).toBeVisible();
      await r.done();
    });

    test("發一則消息", async ({ page, context }) => {
      const { userId, workspaceId } = await newTenant("小安手作");
      await signInAs(context, userId);
      await sql(async (db) => {
        const channel = (await db.query("insert into public.channels (workspace_id, platform, mode, external_id, name) values ($1, 'line', 'simulated', 'sim_' || gen_random_uuid(), '小安的 LINE') returning id", [workspaceId])).rows[0].id;
        const contact = (await db.query("insert into public.contacts (workspace_id, channel_id, external_user_id, display_name) values ($1, $2, 'sim-1', '粉絲一號') returning id", [workspaceId, channel])).rows[0].id;
        await db.query("select public.line_fan($1, true, now())", [contact]);
      });
      await page.goto("/app", { waitUntil: "networkidle" });
      const r = recorder(page, "3-broadcast", size);
      await r.tap("首頁：發消息", page.getByRole("main").getByRole("link", { name: "發消息", exact: true }));
      await r.type("內容", page.getByLabel("內容", { exact: true }), "新的課程開放報名了。");
      page.once("dialog", (d) => d.accept());
      await r.tap("傳給 1 位（再按確定）", button(page, "傳給 1 位"));
      await expect(page.getByRole("status")).toContainText("開始傳送了");
      await r.done();
    });

    test("設定自動回覆", async ({ page, context }) => {
      await signInAs(context, (await newTenant("小安手作")).userId);
      await page.goto("/app", { waitUntil: "networkidle" });
      const r = recorder(page, "4-auto-reply", size);
      await r.tap("選單：自動回覆", menu(page, "自動回覆"));
      await r.tap("建立模擬帳號，開始設定", button(page, "建立模擬帳號，開始設定"));
      await page.waitForURL("**/app/campaigns/new");
      await r.type("名稱", page.getByLabel(/^名稱/), "加一送連結");
      await r.type("關鍵字", page.getByLabel("關鍵字", { exact: true }), "+1");
      await page.getByLabel("關鍵字", { exact: true }).press("Enter");
      await r.tap("儲存並啟用", button(page, "儲存並啟用"));
      await expect(page.getByText("已儲存並啟用。")).toBeVisible();
      await r.done();
    });

    test("連結帳號", async ({ page, context }) => {
      await signInAs(context, (await newTenant("小安手作")).userId);
      await page.goto("/app", { waitUntil: "networkidle" });
      const r = recorder(page, "5-connect", size);
      await r.tap("設定", page.getByRole("link", { name: "設定", exact: true }));
      await r.tap("連結 LINE", page.getByRole("main").getByRole("link", { name: "連結 LINE", exact: true }).first());
      await r.type("Channel ID", page.locator("#line-channel-id"), "1234567890");
      await r.type("Channel secret", page.locator("#line-secret"), "0".repeat(32));
      // 送出會真的連到 LINE，這裡停在送出前
      await r.done();
    });
  });
}
