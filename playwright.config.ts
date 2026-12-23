import { defineConfig, devices } from "@playwright/test";

// 真瀏覽器測試：狀態碼、主要流程、每一頁在手機寬度的版面。
// 需要先 npm run setup 與 npm run build。
// E2E_TARGET=cloudflare 改在 Workers 的執行環境裡跑（要先 npm run cf:build）；E2E_URL 測已經在跑的網站。
// 截圖存在 e2e-results/，在 GitHub Actions 會附在執行紀錄裡。

const PORT = 3199;
/** 假的 Claude，見 tests/helpers/fake-claude.mjs */
const AI_PORT = 3198;
export const baseURL = process.env.E2E_URL ?? `http://localhost:${PORT}`;
const env = {
  APP_URL: baseURL,
  // 正式模式不會用開發用的寄信方式；這裡用 SMTP 接到本機的測試信箱
  SMTP_URL: "smtp://127.0.0.1:55628",
  MAIL_FROM: "hello@example.test",
  ANTHROPIC_API_KEY: "test",
  AI_BASE_URL: `http://127.0.0.1:${AI_PORT}`,
};
const vars = Object.entries(env).map(([name, value]) => `--var "${name}:${value}"`).join(" ");
const command = process.env.E2E_TARGET === "cloudflare" ? `npx wrangler dev --port ${PORT} --inspector-port 0 ${vars}` : `npx next start -p ${PORT}`;

export default defineConfig({
  testDir: "e2e",
  // 速度測試很久，而且同時跑別的會不準，分開執行：SPEED=1 npx playwright test speed
  testIgnore: process.env.SPEED ? [] : "speed.spec.ts",
  outputDir: "e2e-results/failures",
  workers: process.env.SPEED ? 1 : process.env.CI ? 2 : 4,
  forbidOnly: Boolean(process.env.CI),
  reporter: [["list"]],
  timeout: 60_000,
  use: { ...devices["Desktop Chrome"], baseURL, locale: "zh-TW", timezoneId: "Asia/Taipei", trace: "retain-on-failure" },
  webServer: process.env.E2E_URL
    ? undefined
    : [
        { command: "node tests/helpers/fake-claude.mjs", url: env.AI_BASE_URL, env: { FAKE_CLAUDE_PORT: String(AI_PORT) } },
        { command, url: baseURL, env, timeout: 120_000 },
      ],
});
