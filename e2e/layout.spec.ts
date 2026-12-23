import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { layoutProblems, signInAs } from "./helpers";
import { FAN, MEMBER_PARTS, PUBLIC } from "./pages";
import { seedHeavyWorkspace, type Seed } from "./seed";

// 每一頁塞大量假資料，在 320 與 375 寬度檢查：沒有東西超出右邊、文字沒有被擠成直排。
// 截圖存在 e2e-results/screens，改到畫面時要逐張看過。

const SCREENS = "e2e-results/screens";
test.describe.configure({ mode: "parallel" });
let seed: Seed;
test.beforeAll(async () => {
  mkdirSync(SCREENS, { recursive: true });
  seed = await seedHeavyWorkspace();
});

for (const width of [320, 375]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 740 }, hasTouch: true, isMobile: true });

    const check = (group: string, pages: [string, (s: Seed) => string][], signedIn = false) =>
      test(group, async ({ page, context }) => {
        test.setTimeout(180_000);
        if (signedIn) await signInAs(context, seed.userId);
        for (const [name, path] of pages) {
          const response = await page.goto(path(seed), { waitUntil: "networkidle" });
          expect.soft(response?.status() ?? 200, name).toBe(200);
          if (signedIn) expect.soft(new URL(page.url()).pathname, name).toBe(path(seed).split("?")[0]);
          expect.soft(await layoutProblems(page), `${name}（${width}px）`).toEqual([]);
          await page.screenshot({ path: `${SCREENS}/${name}-${width}.png`, fullPage: true });
        }
      });

    check("公開頁", PUBLIC.map((path) => [`site${path.replaceAll("/", "-")}`, () => path]));
    MEMBER_PARTS.forEach((pages, i) => check(`後台${i + 1}`, pages, true));
    check("粉絲活動頁", FAN);
  });
}
