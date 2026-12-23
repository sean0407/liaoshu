import { expect, test } from "@playwright/test";
import { PUBLIC_PATHS } from "../src/lib/public-pages";
import { PUBLIC } from "./pages";

const open = { maxRedirects: 0 };

test("公開頁都打得開", async ({ request }) => {
  for (const path of PUBLIC) {
    expect((await request.get(path, open)).status(), path).toBe(200);
  }
});

test("沒登入時後台一律導去登入頁", async ({ request }) => {
  for (const path of ["/app", "/app/pages", "/app/pages/new", "/app/fans", "/app/settings", "/app/contacts/export", "/app/fans/export", "/admin", "/onboarding"]) {
    const response = await request.get(path, open);
    expect(response.status(), path).toBe(307);
    expect(response.headers().location, path).toMatch(/\/login$/);
  }
});

test("不存在的網址與活動回 404", async ({ request }) => {
  for (const path of ["/nothing-here", "/p/nothere123", "/p/nothere123/confirm", "/p/%27or1=1"]) expect((await request.get(path, open)).status(), path).toBe(404);
});

test("對外頁面有自己的標題、說明、標準網址與分享預覽圖，關掉 JavaScript 也讀得到內容", async ({ browser, baseURL }) => {
  const page = await browser.newPage({ javaScriptEnabled: false });
  const seen = { title: new Set<string>(), description: new Set<string>() };
  const links = new Set<string>();
  const images = new Set<string>();
  for (const path of PUBLIC_PATHS) {
    await page.goto(path);
    const meta = (selector: string, name = "content") => page.locator(`head ${selector}`).getAttribute(name);
    seen.title.add(await page.title());
    const description = (await meta('meta[name="description"]')) ?? "";
    expect(description.length, `${path} 的說明`).toBeGreaterThan(18);
    seen.description.add(description);
    expect(new URL((await meta('link[rel="canonical"]', "href"))!).pathname, path).toBe(path);
    expect(await meta('meta[property="og:title"]'), path).toBeTruthy();
    images.add((await meta('meta[property="og:image"]'))!);
    await expect(page.locator("h1"), path).toHaveCount(1);
    expect((await page.locator("main").innerText()).length, `${path} 的內文`).toBeGreaterThan(120);
    for (const link of await page.locator("a[href^='/']").all()) links.add((await link.getAttribute("href"))!.split("#")[0]);
  }
  expect(seen.title.size).toBe(PUBLIC_PATHS.length);
  expect(seen.description.size).toBe(PUBLIC_PATHS.length);
  for (const image of images) {
    const response = await page.request.get(new URL(new URL(image).pathname, baseURL).href);
    expect(response.headers()["content-type"], image).toBe("image/png");
  }
  // 頁面上每個站內連結都通
  for (const link of links) expect((await page.request.get(link)).status(), link).toBe(200);
  await page.close();
});

test("沒有正式網域時整站不收錄；AI 搜尋讀得到，訓練用的爬蟲被拒絕", async ({ page, request }) => {
  for (const path of [...PUBLIC, "/me", "/nothing-here"]) {
    await page.goto(path);
    await expect(page.locator('head meta[name="robots"]').first(), path).toHaveAttribute("content", /noindex/);
  }
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).not.toContain("Sitemap:");
  expect(robots).toMatch(/User-Agent: GPTBot\n(User-Agent: .*\n)*Disallow: \//);
  expect(robots).toMatch(/User-Agent: OAI-SearchBot\n(User-Agent: .*\n)*Allow: \//);
});

test("還沒核准的教學文章打不開，也不在網站地圖和頁面上", async ({ request }) => {
  const published = PUBLIC_PATHS.filter((path) => path.startsWith("/guides"));
  const sitemap = await (await request.get("/sitemap.xml")).text();
  const help = await (await request.get("/help")).text();
  for (const slug of ["online-draw-guide", "interactive-activity-ideas", "make-a-quiz", "line-friends-to-list"]) {
    if (published.includes(`/guides/${slug}`)) continue;
    expect((await request.get(`/guides/${slug}`, open)).status(), slug).toBe(404);
    expect(sitemap + help, slug).not.toContain(slug);
  }
  if (published.length === 0) expect((await request.get("/guides", open)).status()).toBe(404);
});

test("公開的金鑰沒有私鑰", async ({ request }) => {
  const { keys } = await (await request.get("/api/auth/jwks")).json();
  expect(keys).toHaveLength(1);
  expect(Object.keys(keys[0]).sort()).toEqual(["alg", "crv", "kid", "kty", "use", "x", "y"]);
});

test("排程與 Webhook 沒有密鑰會被拒絕", async ({ request }) => {
  expect((await request.get("/api/cron/process")).status()).toBe(401);
  expect((await request.post("/api/webhooks/meta", { data: {} })).ok()).toBe(false);
});

test("健康檢查會確認資料庫；每一頁都有安全標頭", async ({ request }) => {
  const health = await request.get("/api/health");
  expect(health.status()).toBe(200);
  expect(await health.json()).toMatchObject({ ok: true });
  for (const path of ["/", "/login", "/p/not-exist", "/api/health"]) {
    const headers = (await request.get(path)).headers();
    expect(headers["content-security-policy"], path).toContain("frame-ancestors 'none'");
    expect(headers["x-content-type-options"], path).toBe("nosniff");
    expect(headers["x-powered-by"], path).toBeUndefined();
  }
});

test("Cloudflare 的排程會呼叫到清理與重試", async ({ request }) => {
  test.skip(process.env.E2E_TARGET !== "cloudflare", "只有 Workers 有排程");
  const response = await request.get("/cdn-cgi/handler/scheduled?format=json");
  expect(await response.json()).toMatchObject({ outcome: "ok" });
});
