import { mkdirSync, writeFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import { signInAs, test } from "./helpers";
import { FAN, MEMBER_PARTS, PUBLIC } from "./pages";
import { seedHeavyWorkspace, type Seed } from "./seed";

// 每一頁的自動無障礙檢查：不能有嚴重（critical）或重大（serious）問題（AC55）。

test.describe.configure({ mode: "parallel" });
let seed: Seed;
test.beforeAll(async () => {
  mkdirSync("e2e-results", { recursive: true });
  seed = await seedHeavyWorkspace();
});
test.use({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });

const check = (group: string, pages: [string, (s: Seed) => string][], signedIn = false) =>
  test(`無障礙：${group}`, async ({ page, context }) => {
    test.setTimeout(180_000);
    if (signedIn) await signInAs(context, seed.userId);
    const found: Record<string, { impact: string; pages: string[]; example: string; why: string }> = {};
    for (const [name, path] of pages) {
      await page.goto(path(seed), { waitUntil: "networkidle" });
      const { violations } = await new AxeBuilder({ page }).analyze();
      for (const v of violations.filter((v) => v.impact === "critical" || v.impact === "serious")) {
        const entry = (found[v.id] ??= { impact: v.impact!, pages: [], example: v.nodes[0].html.slice(0, 220), why: v.nodes[0].failureSummary?.split("\n")[1]?.trim() ?? v.help });
        entry.pages.push(`${name}×${v.nodes.length}`);
      }
    }
    writeFileSync(`e2e-results/a11y-${group}.json`, JSON.stringify(found, null, 2));
    expect(found).toEqual({});
  });

check("公開頁", PUBLIC.map((path) => [path, () => path]));
MEMBER_PARTS.forEach((pages, i) => check(`後台${i + 1}`, pages, true));
check("粉絲活動頁", FAN);
