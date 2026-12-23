import { mkdirSync, writeFileSync } from "node:fs";
import { chromium, expect, test, type Browser } from "@playwright/test";
import { baseURL } from "../playwright.config";
import { PUBLIC_PATHS } from "../src/lib/public-pages";

// 對外頁面的速度與搜尋基本檢查（AC54）：Lighthouse 手機模式，每頁跑 3 次取中位數。
//   SPEED=1 E2E_TARGET=cloudflare npx playwright test speed
//   SPEED_RUNS=1 可以只跑一次，-g 可以只跑幾頁

const PORT = 9333;
const RUNS = Number(process.env.SPEED_RUNS) || 3;
const LIMIT = { lcp: 2500, cls: 0.1, seo: 100 };

let browser: Browser;
test.beforeAll(async () => {
  mkdirSync("e2e-results/speed", { recursive: true });
  browser = await chromium.launch({ args: [`--remote-debugging-port=${PORT}`] });
});
test.afterAll(() => browser.close());

const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

for (const path of PUBLIC_PATHS) {
  test(`速度：${path}`, async () => {
    test.setTimeout(180_000);
    const { default: lighthouse } = await import("lighthouse");
    const runs = [];
    for (let i = 0; i < RUNS; i += 1) {
      const result = await lighthouse(`${baseURL}${path}`, {
        port: PORT,
        logLevel: "error",
        onlyCategories: ["performance", "seo"],
        // 測試網址本來就不開放收錄（AC49），這一項只有正式網域才會通過
        skipAudits: ["is-crawlable"],
      });
      const { audits, categories, finalDisplayedUrl } = result!.lhr;
      expect(new URL(finalDisplayedUrl).pathname, "量到的要是這一頁，不是轉址後的").toBe(path);
      runs.push({
        lcp: audits["largest-contentful-paint"].numericValue!,
        cls: audits["cumulative-layout-shift"].numericValue!,
        seo: Math.round(categories.seo.score! * 100),
        score: Math.round(categories.performance.score! * 100),
        // 哪一塊在動，超過標準時才知道要改哪裡
        moved: ((audits["layout-shifts"]?.details as { items?: { score: number; node?: { snippet?: string } }[] } | undefined)?.items ?? []).map((item) => `${item.score.toFixed(3)} ${item.node?.snippet ?? ""}`),
        seoFailed: categories.seo.auditRefs.map(({ id }) => audits[id]).filter((audit) => audit?.score === 0).map((audit) => audit.id),
      });
    }
    const result = { path, lcp: Math.round(median(runs.map((r) => r.lcp))), cls: Number(median(runs.map((r) => r.cls)).toFixed(3)), seo: median(runs.map((r) => r.seo)), score: median(runs.map((r) => r.score)) };
    console.log(`${path}：主要內容 ${result.lcp} ms、位移 ${result.cls}、SEO ${result.seo}、效能 ${result.score}`);
    writeFileSync(`e2e-results/speed/${path.replaceAll("/", "-").slice(1) || "home"}.json`, JSON.stringify({ ...result, runs }, null, 2));
    expect.soft(result.lcp, "主要內容出現（毫秒）").toBeLessThanOrEqual(LIMIT.lcp);
    expect.soft(result.cls, `版面位移：${runs.flatMap((r) => r.moved).join("、")}`).toBeLessThanOrEqual(LIMIT.cls);
    expect.soft(result.seo, `SEO 沒過：${runs.flatMap((r) => r.seoFailed)}`).toBe(LIMIT.seo);
  });
}
