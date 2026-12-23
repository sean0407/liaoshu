import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { layoutProblems, signInAs } from "./helpers";
import { seedHeavyWorkspace, type Seed } from "./seed";

// 每一頁塞大量假資料，在 320 與 375 寬度檢查：沒有東西超出右邊、文字沒有被擠成直排。
// 截圖存在 e2e-results/screens，改到畫面時要逐張看過。

const PUBLIC = ["/", "/login", "/signup", "/forgot-password", "/auth/confirm", "/privacy", "/terms", "/data-deletion"];
const MEMBER: [name: string, path: (s: Seed) => string][] = [
  ["app", () => "/app"],
  ["pages", () => "/app/pages"],
  ["pages-new", () => "/app/pages/new"],
  ["page-claim", (s) => `/app/pages/${s.pages.claim.id}`],
  ["page-quiz", (s) => `/app/pages/${s.pages.quiz.id}`],
  ["page-draw-done", (s) => `/app/pages/${s.pages.draw.id}`],
  ["page-line", (s) => `/app/pages/${s.pages.line.id}`],
  ["page-draw-open", (s) => `/app/pages/${s.pages.openDraw.id}`],
  ["fans", () => "/app/fans"],
  ["fans-tag", () => `/app/fans?tag=${encodeURIComponent("想要試用包而且住在外島需要另外計算運費".slice(0, 20))}`],
  ["broadcasts", () => "/app/broadcasts?done=sent"],
  ["broadcast-new", () => `/app/broadcasts/new?tag=${encodeURIComponent("想要試用包而且住在外島需要另外計算運費".slice(0, 20))}`],
  ["campaigns", () => "/app/campaigns"],
  ["campaign-new", () => "/app/campaigns/new"],
  ["comments", () => "/app/campaigns/comments"],
  ["campaign-page", (s) => `/app/campaigns/${s.pageCampaign}`],
  ["campaign", (s) => `/app/campaigns/${s.campaigns[1]}`],
  ["flows", () => "/app/flows"],
  ["flow", (s) => `/app/flows/${s.flows[1]}`],
  ["dm", () => "/app/dm"],
  ["inbox", () => "/app/inbox"],
  ["inbox-all", () => "/app/inbox?filter=all"],
  ["contacts", () => "/app/contacts"],
  ["contact", (s) => `/app/contacts/${s.contacts[0]}`],
  ["channels", () => "/app/channels"],
  ["line-new", () => "/app/channels/line"],
  ["line-fix", (s) => `/app/channels/line?id=${s.line}`],
  ["inbox-draft", (s) => `/app/inbox?c=${s.contacts[1]}`],
  ["inbox-draft-unsure", (s) => `/app/inbox?c=${s.contacts[3]}`],
  ["inbox-line", (s) => `/app/inbox?c=${s.lineContacts[0]}`],
  ["inbox-line-blocked", (s) => `/app/inbox?c=${s.lineContacts[1]}`],
  ["inbox-threads", (s) => `/app/inbox?c=${s.threadsContact}`],
  ["simulator-threads", (s) => `/app/simulator?channel=${s.threads}`],
  ["simulator", () => "/app/simulator"],
  ["simulator-line", (s) => `/app/simulator?channel=${s.lineReady}`],
  ["settings", () => "/app/settings"],
  ["admin", () => "/admin"],
  ["reset-expired", () => "/reset-password"],
];
const FAN: [name: string, path: (s: Seed) => string][] = [
  ["p-claim", (s) => `/p/${s.pages.claim.slug}`],
  ["p-quiz", (s) => `/p/${s.pages.quiz.slug}`],
  ["p-draw", (s) => `/p/${s.pages.openDraw.slug}`],
  ["p-draw-ended", (s) => `/p/${s.pages.draw.slug}`],
  ["p-line-draw", (s) => `/p/${s.pages.lineDraw.slug}`],
  ["p-line-english", (s) => `/p/${s.pages.lineEnglish.slug}`],
  ["p-paused", (s) => `/p/${s.pages.ended.slug}`],
  ["p-english", (s) => `/p/${s.pages.english.slug}`],
  ["p-draw-proof", (s) => `/p/${s.pages.draw.slug}/draw`],
  ["p-draw-proof-open", (s) => `/p/${s.pages.openDraw.slug}/draw`],
  ["p-report", (s) => `/p/${s.pages.claim.slug}/report`],
  ["p-report-english", (s) => `/p/${s.pages.english.slug}/report`],
  ["me-ask", () => "/me"],
  ["p-confirm", (s) => `/p/${s.pages.claim.slug}/confirm#x`],
];

const SCREENS = "e2e-results/screens";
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
    check("後台", MEMBER, true);
    check("粉絲活動頁", FAN);
  });
}
