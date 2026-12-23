import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { adminDb } from "@/lib/db/client";
import { listedPages } from "@/lib/pages/entries";
import { officialUrl } from "@/lib/site";

// 商家自己打開收錄、而且正在進行的活動。整站還沒開放收錄時是空的，也不查資料庫。
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const site = officialUrl();
  if (!site) return [];
  return (await listedPages(adminDb())).map((page) => ({ url: `${site}/p/${page.slug}`, lastModified: page.updated_at }));
}
