// 正式公開（開放搜尋收錄）前還缺什麼。
//   APP_URL=<目前的網址> MONITOR_SECRET=… [OFFICIAL_URL=<正式網域>] npm run launch:check
// 加上 --gate 給部署流程用：有缺就失敗，部署不會繼續。那裡的紀錄是公開的，所以只說缺幾項，不說是哪幾項。
// 已經公開之後不擋部署；網站壞到看不出來有沒有公開時，部署流程可以勾選「緊急修正」略過。
import { fileURLToPath } from "node:url";

export const REQUIRED = {
  legal: ["營運者名稱、客服 Email 等資訊填齊", "填 src/lib/brand.ts 的 LEGAL，請律師看過條款與隱私權政策，再部署一次。"],
  mail: ["寄得出驗證信", "docs/deploy.md「第一次」第 5 步。"],
  cron: ["排程正常執行", "docs/deploy.md「來訪數與監控」第 1 步；已經設定好的話，看 Workers 的 Logs。"],
  monitor: ["網站監控正常回報", "docs/deploy.md「來訪數與監控」第 2 到 4 步。"],
  backup: ["26 小時內有成功的備份", "docs/deploy.md「備份」。"],
  admin: ["至少有一位平台管理員", "README「設定平台管理員」。"],
  twoStep: ["每一位平台管理員都開啟了兩步驟驗證", "到後台「設定 → 一般」開啟。"],
  domain: ["正式網域已經買好，並接到這個網站", "買網域，在 Cloudflare 接到這個 Worker，再用 OFFICIAL_URL=https://<正式網域> 重新檢查。"],
  robots: ["Cloudflare 沒有改寫爬蟲規則，AI 搜尋讀得到網站", "到 Cloudflare 的「AI Crawl Control」關掉「封鎖 AI 爬蟲」和「代管 robots.txt」。"],
};
export const OPTIONAL = {
  newsletter: "Email 群發",
  push: "手機與電腦通知",
  instagram: "連結 Instagram",
  facebook: "連結 Facebook",
  threads: "連結 Threads",
  ai: "AI 做活動與回覆（按用量付費）",
};
/** 程式看不出來，要自己確認的 */
const BY_HAND = ["Cloudflare 的「AI Crawl Control」沒有封鎖 AI 搜尋的爬蟲（從外面只看得出一部分）", "條款與隱私權政策請律師看過", "用正式網域註冊一次，確認驗證信沒有進垃圾郵件匣", "還原演練做過一次（docs/deploy.md「備份」）", "開放後到 Google Search Console 驗證網域並送出 sitemap"];

/** 正式網域的格式：https，而且不是測試網址。和 src/lib/site.ts 的 officialUrl 相同 */
export function domainOf(value) {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === "https:" && !/(^|\.)(workers\.dev|pages\.dev|localhost)$/.test(url.hostname) ? url.origin : null;
}

/** 回傳 { open, missing, off }：已經公開了沒、還缺的必要項目、還沒開放的功能 */
export async function inspect({ appUrl, officialUrl, secret, fetch = globalThis.fetch }) {
  const read = (url, headers = {}) => fetch(url, { headers, redirect: "manual", signal: AbortSignal.timeout(20_000) });
  const response = await read(new URL("/api/launch", appUrl), { Authorization: `Bearer ${secret}` });
  if (!response.ok) throw new Error(`網站回應 ${response.status}。確認網址，以及兩邊的 MONITOR_SECRET 一樣`);
  const { open, required, optional } = await response.json();

  const domain = domainOf(officialUrl);
  const outside = { domain: false, robots: false };
  if (domain) {
    const version = async (site) => (await (await read(new URL("/api/health", site))).json()).version;
    outside.domain = await Promise.all([version(appUrl), version(domain)]).then(([a, b]) => Boolean(a) && a === b, () => false);
    outside.robots = await readable(domain, read).catch(() => false);
  }
  const state = { ...required, ...outside };
  return {
    open,
    // 照這裡的清單檢查，網站少回報一項也算沒做到
    missing: Object.keys(REQUIRED).filter((name) => state[name] !== true),
    off: Object.keys(OPTIONAL).filter((name) => optional[name] !== true),
  };
}

/** 用 AI 搜尋爬蟲的名字讀得到首頁，而且 robots.txt 還是網站自己的那一份 */
async function readable(domain, read) {
  const [home, robots] = await Promise.all([read(domain, { "User-Agent": "Mozilla/5.0 (compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)" }), read(new URL("/robots.txt", domain))]);
  const rules = await robots.text();
  return home.ok && robots.ok && rules.includes("OAI-SearchBot") && !/cloudflare managed/i.test(rules);
}

/** 首頁沒有「不收錄」的標記，就是已經公開了。要認得出是自己的首頁，不能是主機的錯誤頁。 */
export async function alreadyOpen(officialUrl, fetch = globalThis.fetch) {
  const domain = domainOf(officialUrl);
  if (!domain) return false;
  try {
    const response = await fetch(domain, { redirect: "manual", signal: AbortSignal.timeout(20_000) });
    const html = await response.text();
    return response.ok && html.includes("聊熟") && !/<meta[^>]+noindex/i.test(html);
  } catch {
    return false;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { APP_URL: appUrl, OFFICIAL_URL: officialUrl, MONITOR_SECRET: secret } = process.env;
  if (!appUrl || !secret) throw new Error("需要 APP_URL 與 MONITOR_SECRET");
  const gate = process.argv.includes("--gate");
  const { open, missing, off } = await inspect({ appUrl, officialUrl, secret }).catch(async (err) => {
    // 公開之後網站出錯時，最需要的就是部署修正，不能因為檢查不了就擋住
    if (gate && (await alreadyOpen(officialUrl))) return { open: true, missing: [], off: [] };
    if (gate) console.error("::error::現在檢查不了網站，也看不出是否已經公開。還沒公開的話，先拿掉 OFFICIAL_URL 部署一次；已經公開、要緊急修正的話，重新執行並勾選「緊急修正」。");
    throw err;
  });
  if (gate) {
    // 已經公開之後，不能因為一次備份延遲就擋住修正
    if (missing.length === 0 || open) console.log(open ? "已經開放收錄" : "必要的項目都做到了");
    else {
      console.error(`::error::還有 ${missing.length} 項沒做到，不能開放搜尋收錄。在自己的電腦執行 npm run launch:check 看是哪幾項。`);
      process.exitCode = 1;
    }
  } else {
    console.log("必要\n");
    for (const [name, [title, how]] of Object.entries(REQUIRED)) console.log(missing.includes(name) ? `  ✗ ${title}\n      ${how}` : `  ✓ ${title}`);
    console.log("\n選用（沒設定只是不開放那個功能）\n");
    for (const [name, title] of Object.entries(OPTIONAL)) console.log(`  ${off.includes(name) ? "－" : "✓"} ${title}`);
    console.log("\n要自己確認\n");
    for (const item of BY_HAND) console.log(`  □ ${item}`);
    console.log(missing.length === 0 ? "\n必要的項目都做到了，可以開放搜尋收錄。" : `\n還缺 ${missing.length} 項，現在不能開放搜尋收錄。`);
    if (missing.length > 0) process.exitCode = 1;
  }
}
