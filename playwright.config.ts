import { defineConfig, devices } from "@playwright/test";

// 真瀏覽器測試：狀態碼、主要流程、每一頁在手機寬度的版面。
// 需要先 npm run setup 與 npm run build。截圖存在 e2e-results/，在 GitHub Actions 會附在執行紀錄裡。

const PORT = 3199;
export const baseURL = process.env.E2E_URL ?? `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "e2e",
  outputDir: "e2e-results/failures",
  workers: process.env.CI ? 2 : 3,
  forbidOnly: Boolean(process.env.CI),
  reporter: [["list"]],
  timeout: 60_000,
  use: { ...devices["Desktop Chrome"], baseURL, locale: "zh-TW", timezoneId: "Asia/Taipei", trace: "retain-on-failure" },
  webServer: process.env.E2E_URL
    ? undefined
    : {
        command: `npx next start -p ${PORT}`,
        url: baseURL,
        env: {
          APP_URL: baseURL,
          // 正式模式一律走 SMTP；這裡接到本機的測試信箱
          SMTP_URL: "smtp://127.0.0.1:55628",
          MAIL_FROM: "hello@example.test",
        },
      },
});
