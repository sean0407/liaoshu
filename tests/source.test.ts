import { afterEach, describe, expect, it, vi } from "vitest";
import { analyticsReady, visitsBySource } from "@/lib/analytics";
import { PUBLIC_PATHS } from "@/lib/public-pages";
import { sourceOf, visitSource } from "@/lib/source";

const SITE = "https://liaoshu.example";
const from = (referrer: string, { path = "/", userAgent = "Mozilla/5.0" } = {}) => sourceOf({ url: SITE + path, referrer, userAgent });

describe("來源分類", () => {
  it.each([
    ["https://www.google.com/", "search"],
    ["https://www.google.com.tw/search", "search"],
    ["https://gemini.google.com/app", "ai"],
    ["https://chatgpt.com/", "ai"],
    ["https://l.instagram.com/?u=x", "instagram"],
    ["https://lm.facebook.com/", "facebook"],
    ["https://www.threads.com/@a", "threads"],
    ["https://liff.line.me/1", "line"],
    ["https://m.youtube.com/watch", "youtube"],
    [`${SITE}/p/abc`, "activity"],
    [`${SITE}/pricing`, "direct"],
    ["https://blog.example.net/", "other"],
    // 名字像但不是同一個網站
    ["https://notgoogle.com/", "other"],
    ["https://instagram.com.evil.test/", "other"],
    ["android-app://com.google.android.gm/", "direct"],
    ["亂填", "direct"],
    ["", "direct"],
  ])("%s → %s", (referrer, source) => expect(from(referrer)).toBe(source));

  it("連結上標的來源優先；App 裡的瀏覽器看得出是哪個 App", () => {
    expect(from("https://www.google.com/", { path: "/?utm_source=IG" })).toBe("instagram");
    expect(from("", { path: "/?utm_source=activity" })).toBe("activity");
    expect(from("", { path: "/?utm_source=王小明" })).toBe("other");
    expect(from("", { userAgent: "Mozilla/5.0 (iPhone) Instagram 350.0" })).toBe("instagram");
    expect(from("", { userAgent: "Mozilla/5.0 Mobile Line/14.1" })).toBe("line");
    expect(from("", { userAgent: "Mozilla/5.0 Mobile Safari" })).toBe("direct");
  });
});

describe("算不算一次來訪", () => {
  const open = (path: string, headers: Record<string, string> = {}, method = "GET") =>
    visitSource(new Request(SITE + path, { method, headers: { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "cross-site", ...headers } }));

  it("從站外打開介紹頁算一次；每個公開頁都算得到，條款頁不算", () => {
    expect(open("/", { referer: "https://www.google.com/" })).toBe("search");
    expect(open("/signup")).toBe("direct");
    const missed = PUBLIC_PATHS.filter((path) => open(path) === null);
    expect(missed).toEqual(["/privacy", "/terms", "/data-deletion"]);
  });

  it("站內換頁、預先載入、程式、後台、粉絲的活動頁都不算；從活動頁點過來的算", () => {
    expect(open("/pricing", { "sec-fetch-site": "same-origin", referer: `${SITE}/` })).toBeNull();
    expect(open("/", { "sec-fetch-site": "same-origin", referer: `${SITE}/p/abc` })).toBe("activity");
    expect(open("/", { "sec-purpose": "prefetch" })).toBeNull();
    expect(open("/", { "sec-fetch-dest": "empty", "sec-fetch-mode": "cors" })).toBeNull();
    expect(visitSource(new Request(`${SITE}/`))).toBeNull();
    expect(open("/", {}, "POST")).toBeNull();
    for (const path of ["/app", "/admin", "/p/abc", "/me", "/login", "/api/health"]) expect(open(path), path).toBeNull();
  });
});

describe("讀來訪數", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("沒設定就不讀；讀到的只留認得的來源，字串數字也算得對", async () => {
    expect(analyticsReady()).toBe(false);
    const rows = [{ source: "search", visits: "12" }, { source: "line", visits: 3 }, { source: "奇怪的值", visits: 9 }];
    const fetched = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: rows }));
    vi.stubGlobal("fetch", fetched);
    expect(await visitsBySource(new Date("2027-01-01T00:00:00+08:00"))).toEqual({ search: 12, line: 3 });
    expect(fetched.mock.calls[0][1]?.body).toContain(`toDateTime(${Date.UTC(2026, 11, 31, 16) / 1000})`);
  });

  it("Cloudflare 回錯誤時丟出來，不當成 0", async () => {
    vi.stubGlobal("fetch", async () => new Response("no", { status: 403 }));
    await expect(visitsBySource(new Date())).rejects.toThrow("403");
  });
});
