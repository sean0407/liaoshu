import { HELP } from "@/content/help";
import { FEATURE_PAGES } from "@/content/site-pages";
import { publishedGuides } from "@/lib/guides";

const guides = publishedGuides();

/** 可以被搜尋引擎收錄的固定頁面，網站地圖與測試共用 */
export const PUBLIC_PATHS: string[] = [
  "/",
  ...FEATURE_PAGES.map(({ path }) => path),
  "/pricing",
  "/help",
  ...HELP.map(({ slug }) => `/help/${slug}`),
  "/help/contact",
  ...(guides.length > 0 ? ["/guides", ...guides.map(({ slug }) => `/guides/${slug}`)] : []),
  "/privacy",
  "/terms",
  "/data-deletion",
];
