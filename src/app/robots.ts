import type { MetadataRoute } from "next";
import { officialUrl, SEARCH_BOTS, TRAINING_BOTS } from "@/lib/site";

// 不收錄的頁面用頁面上的 noindex 標記，不在這裡擋：擋了爬蟲就讀不到標記，網址反而可能被列出來。
export default function robots(): MetadataRoute.Robots {
  const site = officialUrl();
  return {
    rules: [
      { userAgent: "*", allow: "/" },
      { userAgent: SEARCH_BOTS, allow: "/" },
      { userAgent: TRAINING_BOTS, disallow: "/" },
    ],
    ...(site ? { sitemap: [`${site}/sitemap.xml`, `${site}/p/sitemap.xml`] } : {}),
  };
}
