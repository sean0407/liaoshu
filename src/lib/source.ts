// 訪客從哪裡來，只分成下面幾類。入口的 worker.mjs、註冊表單和平台管理共用，所以不能用到只有伺服器或瀏覽器才有的東西。
//
// 不用 Cookie，也不記網址、IP 或裝置：來訪只留「哪一類」加一筆；註冊時把同一類寫在帳號上，之後才算得出哪個來源真的有人在用。

export const SOURCES = { search: "搜尋引擎", ai: "AI 搜尋", instagram: "Instagram", facebook: "Facebook", threads: "Threads", line: "LINE", youtube: "YouTube", activity: "聊熟的活動頁", other: "其他網站", direct: "直接打開" } as const;
export type Source = keyof typeof SOURCES;
export const isSource = (value: unknown): value is Source => typeof value === "string" && Object.hasOwn(SOURCES, value);

const HOSTS: [Source, RegExp][] = [
  ["ai", /(^|\.)(chatgpt\.com|openai\.com|perplexity\.ai|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com)$/],
  ["search", /(^|\.)(google\.[a-z.]+|bing\.com|yahoo\.[a-z.]+|duckduckgo\.com|ecosia\.org|brave\.com)$/],
  ["instagram", /(^|\.)instagram\.com$/],
  ["facebook", /(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/],
  ["threads", /(^|\.)threads\.(net|com)$/],
  ["line", /(^|\.)(line\.me|line\.biz|lin\.ee|liff\.line\.me)$/],
  ["youtube", /(^|\.)(youtube\.com|youtu\.be)$/],
];

/** 連結上標的 utm_source，例如 ig、google */
const CAMPAIGNS: [Source, RegExp][] = [
  ["ai", /chatgpt|openai|perplexity|claude|gemini|copilot/],
  ["search", /google|bing|yahoo/],
  ["instagram", /^ig$|instagram/],
  ["facebook", /^fb$|facebook/],
  ["threads", /threads/],
  ["line", /^line/],
  ["youtube", /^yt$|youtube/],
  ["activity", /^activity$/],
];

/** App 裡的瀏覽器通常不說從哪裡來，但會說自己是哪個 App */
const APPS: [Source, RegExp][] = [
  ["threads", /Barcelona/],
  ["instagram", /Instagram/],
  ["facebook", /FBAN|FBAV/],
  ["line", /\bLine\//],
];

const match = (list: [Source, RegExp][], value: string) => list.find(([, pattern]) => pattern.test(value))?.[0];

/** url：打開的網址；referrer：前一頁；userAgent：瀏覽器自稱 */
export function sourceOf({ url, referrer, userAgent }: { url: string; referrer: string; userAgent: string }): Source {
  const here = new URL(url);
  const campaign = here.searchParams.get("utm_source")?.trim().toLowerCase();
  if (campaign) return match(CAMPAIGNS, campaign) ?? "other";
  const from = URL.canParse(referrer) ? new URL(referrer) : null;
  if (from?.host === here.host) return from.pathname.startsWith("/p/") ? "activity" : "direct";
  // Android 的 App 會寫成 android-app://com.google.android.gm，網址裡是 App 名稱，不是網站
  if (from && /^https?:$/.test(from.protocol)) return match(HOSTS, from.hostname) ?? "other";
  return match(APPS, userAgent) ?? "direct";
}

/** 介紹聊熟的頁面與註冊頁。活動頁是商家的粉絲在看，不算聊熟的訪客。 */
const LANDING = /^\/(online-draw|quiz|gift|line-list|pricing|signup|help(\/[a-z-]+)?|guides(\/[a-z0-9-]+)?)?$/;

/** 這次請求算不算一次來訪；算的話回傳來源。只算真的在瀏覽器打開、而且從站外（或活動頁）進來的。 */
export function visitSource(request: Request): Source | null {
  const url = new URL(request.url);
  const header = (name: string) => request.headers.get(name) ?? "";
  if (request.method !== "GET" || !LANDING.test(url.pathname)) return null;
  // 瀏覽器會自己帶這兩個標頭，搜尋引擎的爬蟲和程式通常不會；預先載入的也不算
  if (header("sec-fetch-dest") !== "document" || header("sec-fetch-mode") !== "navigate" || header("sec-purpose")) return null;
  const source = sourceOf({ url: request.url, referrer: header("referer"), userAgent: header("user-agent") });
  // 站內換頁不再算一次
  return header("sec-fetch-site") === "same-origin" && source !== "activity" ? null : source;
}
