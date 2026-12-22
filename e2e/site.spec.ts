import { expect, test } from "@playwright/test";

const open = { maxRedirects: 0 };

test("公開頁都打得開", async ({ request }) => {
  for (const path of ["/", "/login", "/signup", "/forgot-password", "/auth/confirm", "/privacy", "/terms", "/data-deletion"]) {
    expect((await request.get(path, open)).status(), path).toBe(200);
  }
});

test("沒登入時後台一律導去登入頁", async ({ request }) => {
  for (const path of ["/app", "/app/pages", "/app/pages/new", "/app/fans", "/app/settings", "/app/contacts/export", "/admin", "/onboarding"]) {
    const response = await request.get(path, open);
    expect(response.status(), path).toBe(307);
    expect(response.headers().location, path).toMatch(/\/login$/);
  }
});

test("不存在的網址與活動回 404", async ({ request }) => {
  for (const path of ["/nothing-here", "/p/nothere123", "/p/nothere123/confirm", "/p/%27or1=1"]) expect((await request.get(path, open)).status(), path).toBe(404);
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
