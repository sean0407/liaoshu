import type { Metadata } from "next";
import { appUrl } from "./app-url";
import { BRAND, LEGAL_READY } from "./brand";

// 對外頁面的標準網址、收錄規則與分享預覽圖。
//
// 整站預設不收錄。部署時設定 OFFICIAL_URL（正式網域）才開放，而且法律頁要填齊。
// 這個值在建置時就決定（next.config.ts 會寫進程式），因為首頁這類頁面是建置時產生的。

/** 正式網域，例如 https://example.tw。測試網址、沒設定、格式不對或法律頁還沒填齊都回傳 null */
export function officialUrl(ready = LEGAL_READY): string | null {
  const value = process.env.OFFICIAL_URL;
  if (!value || !ready || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.protocol !== "https:" || /(^|\.)(workers\.dev|pages\.dev|localhost)$/.test(url.hostname)) return null;
  return url.origin;
}

/** 標準網址與預覽圖用的網站根網址。測試網址時用 APP_URL */
export function siteUrl(): string {
  // 只在本機或 CI 建置時才會兩個都沒有
  return officialUrl() ?? (process.env.APP_URL ? appUrl() : "http://localhost:3000");
}

export const NO_INDEX = { index: false, follow: false } as const;

/** 整站的設定，放在最外層的 layout：沒有正式網域時，每一頁都不收錄 */
export function siteMetadata(): Metadata {
  return {
    metadataBase: new URL(siteUrl()),
    title: { default: `${BRAND.name}｜${BRAND.tagline}`, template: `%s｜${BRAND.name}` },
    description: BRAND.description,
    ...(officialUrl() ? {} : { robots: NO_INDEX }),
  };
}

type PublicPage = {
  path: string;
  title: string;
  description: string;
  /** public/og 裡的檔名，1200×630 */
  image?: string;
  /** 標題已經有品牌名稱時，不再加上後綴 */
  absolute?: boolean;
  type?: "website" | "article";
};

/** 對外頁面自己的標題、說明、標準網址與分享預覽圖 */
export function publicMetadata({ path, title, description, image = "home", absolute = false, type = "website" }: PublicPage): Metadata {
  return {
    title: absolute ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    openGraph: { title, description, url: path, type, siteName: BRAND.name, locale: "zh_TW", images: [{ url: `/og/${image}.png`, width: 1200, height: 630, alt: title }] },
    twitter: { card: "summary_large_image" },
  };
}

/**
 * 拿內容去訓練模型的爬蟲，一律拒絕。名稱以各家官方說明為準：
 * - GPTBot：https://developers.openai.com/api/docs/bots
 * - ClaudeBot：https://support.claude.com/en/articles/8896518
 * - Google-Extended：https://developers.google.com/crawling/docs/google-extended
 *   它也管 Gemini 的引用，兩者不能分開；不影響 Google 搜尋的收錄與排名。
 * - Applebot-Extended：https://support.apple.com/en-us/119829
 * - meta-externalagent：https://developers.facebook.com/docs/sharing/webmasters/web-crawlers
 * - Amazonbot：https://developer.amazon.com/amazonbot
 * - CCBot（公開的網頁資料庫，常被拿去訓練）：https://commoncrawl.org/ccbot
 */
export const TRAINING_BOTS = ["GPTBot", "ClaudeBot", "Google-Extended", "Applebot-Extended", "meta-externalagent", "Amazonbot", "CCBot"];

/** AI 搜尋與替使用者讀網頁的爬蟲，明確允許。來源同上，Perplexity 見 https://docs.perplexity.ai/guides/bots */
export const SEARCH_BOTS = ["OAI-SearchBot", "ChatGPT-User", "Claude-SearchBot", "Claude-User", "PerplexityBot", "Perplexity-User", "meta-webindexer", "Amzn-SearchBot", "Applebot"];
