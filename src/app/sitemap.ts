import type { MetadataRoute } from "next";
import { PUBLIC_PATHS } from "@/lib/public-pages";
import { siteUrl } from "@/lib/site";

// 固定的對外頁面，建置時產生。商家打開收錄的活動在 /p/sitemap.xml。
export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_PATHS.map((path) => ({ url: `${siteUrl()}${path === "/" ? "" : path}` }));
}
