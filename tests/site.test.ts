import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { PUBLIC_PATHS } from "@/lib/public-pages";
import { officialUrl, SEARCH_BOTS, siteMetadata, siteUrl, TRAINING_BOTS } from "@/lib/site";

// 法律頁的資料由 Sean 填，這裡假裝已經填齊；沒填齊的情況直接把 ready 傳進去測。
vi.mock("@/lib/brand", async (original) => ({ ...(await original<object>()), LEGAL_READY: true }));

beforeEach(() => {
  vi.stubEnv("OFFICIAL_URL", "");
  vi.stubEnv("APP_URL", "https://liaoshu.someone.workers.dev");
});

describe("只有正式網域才開放收錄", () => {
  it.each(["", "https://liaoshu.someone.workers.dev", "http://liaoshu.example", "https://localhost", "liaoshu.example"])("不開放：%s", (value) => {
    vi.stubEnv("OFFICIAL_URL", value);
    expect(officialUrl()).toBeNull();
    expect(siteMetadata().robots).toEqual({ index: false, follow: false });
    expect(robots().sitemap).toBeUndefined();
  });

  it("設定了正式網域就開放，標準網址與網站地圖都用它", () => {
    vi.stubEnv("OFFICIAL_URL", "https://liaoshu.example/");
    expect(siteMetadata().robots).toBeUndefined();
    expect(siteUrl()).toBe("https://liaoshu.example");
    expect(robots().sitemap).toEqual(["https://liaoshu.example/sitemap.xml", "https://liaoshu.example/p/sitemap.xml"]);
    expect(sitemap()).toHaveLength(PUBLIC_PATHS.length);
    expect(sitemap()[0].url).toBe("https://liaoshu.example");
  });

  it("營運者與聯絡方式還沒填齊時，設了網域也不開放", () => {
    vi.stubEnv("OFFICIAL_URL", "https://liaoshu.example");
    expect(officialUrl(false)).toBeNull();
  });
});

it("AI 搜尋讀得到，訓練用的爬蟲被拒絕；不收錄的頁面不在這裡擋", () => {
  const { rules } = robots();
  const ruleOf = (bot: string) => [rules].flat().find((rule) => [rule.userAgent].flat().includes(bot));
  for (const bot of ["*", ...SEARCH_BOTS]) expect(ruleOf(bot), bot).toMatchObject({ allow: "/" });
  for (const bot of ["*", ...SEARCH_BOTS]) expect(ruleOf(bot)?.disallow, bot).toBeUndefined();
  for (const bot of TRAINING_BOTS) expect(ruleOf(bot), bot).toMatchObject({ disallow: "/" });
  expect(SEARCH_BOTS.filter((bot) => TRAINING_BOTS.includes(bot))).toEqual([]);
});

it("每一頁都決定過要不要收錄：不是對外頁面，就要標示不收錄", () => {
  const pages = readdirSync("src/app", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith("page.tsx")).map((f) => join("src/app", f));
  expect(pages.length).toBeGreaterThan(40);
  const decided = (file: string) => {
    if (/publicMetadata\(|NO_INDEX|index: false/.test(readFileSync(file, "utf8"))) return true;
    for (let dir = dirname(file); dir !== "src/app"; dir = dirname(dir)) {
      const layout = join(dir, "layout.tsx");
      if (existsSync(layout) && /NO_INDEX|index: false/.test(readFileSync(layout, "utf8"))) return true;
    }
    return false;
  };
  expect(pages.filter((file) => !decided(file))).toEqual([]);
});
