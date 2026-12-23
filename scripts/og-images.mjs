// 產生分享預覽圖（1200×630，存到 public/og）和各種尺寸的網站圖示（從 src/app/icon.svg）。
// 改了標題、圖示或加了新頁面時重跑：
//   npm run build && npx next start -p 3197，另一個視窗執行 node scripts/og-images.mjs http://localhost:3197
// 借用網站自己的字型與顏色，所以網站要先跑起來。
import { mkdir, readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

const site = process.argv[2] ?? "http://localhost:3000";

// [文字泡泡的顏色, 底色, 標題的顏色]。品牌頁用深綠，活動用粉絲看到的五種配色
const COLORS = { brand: ["#ffc233", "#163e2b", "#f6f4e9"], leaf: ["#1f7a4d", "#edf6ea"], persimmon: ["#b8430f", "#fdf0e6"], berry: ["#a8245a", "#fbedf2"], sea: ["#1b5f9e", "#eaf3fa"], grape: ["#67429b", "#f3eef9"] };

/** 檔名、標題（一行一段）、對話（粉絲看到的一問一答）、顏色 */
const CARDS = [
  ["home", ["把路過的人，", "聊成熟客"], ["早上的第一口，你希望是？", "明亮帶果酸"], "brand"],
  ["online-draw", ["線上抽獎，", "結果人人看得到"], ["你最想看到我們推出什麼？", "新口味"], "persimmon"],
  ["quiz", ["做一個測驗，", "讓粉絲自己告訴你"], ["放假的下午，你比較想？", "窩在家裡慢慢泡"], "grape"],
  ["gift", ["送一份小禮物，", "多一位能再聯絡的粉絲"], ["你平常的膚質比較接近？", "常常覺得乾"], "berry"],
  ["line-list", ["不只加 LINE 好友，", "還知道他喜歡什麼"], ["說到換季保養，你是哪一種？", "剛開始接觸"], "sea"],
  ["pricing", ["免費就能開始"], ["要綁信用卡嗎？", "不用"], "brand"],
  ["help", ["說明中心"], ["怎麼做第一個活動？", "填一句話就有草稿"], "brand"],
  ...Object.keys(COLORS).filter((theme) => theme !== "brand").map((theme) => [`activity-${theme}`, ["點開來，", "聊兩句"], ["嗨！有個小活動想邀你", "好，我看看"], theme]),
];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, bypassCSP: true });
// 等網頁自己的程式跑完再換內容，不然會被它蓋回去
await page.goto(site, { waitUntil: "networkidle" });
await mkdir("public/og", { recursive: true });
for (const [name, title, [ask, answer], theme] of CARDS) {
  const [color, tint, ink = "#14301f"] = COLORS[theme];
  const [font, weight] = name.startsWith("activity-") ? ["--font-hand", 400] : ["--font-display", 900];
  await page.evaluate(
    ({ title, ask, answer, color, tint, ink, font, weight, onColor }) => {
      document.body.innerHTML = `
        <div style="position:fixed;inset:0;background:${tint};color:${ink};display:flex;flex-direction:column;justify-content:space-between;padding:64px 72px;font-family:var(--font-sans)">
          <div style="font-family:var(${font});font-weight:${weight};font-size:82px;line-height:1.28">${title.map((line) => `<div>${line}</div>`).join("")}</div>
          <div style="display:flex;flex-direction:column;gap:18px;font-size:34px;line-height:1.4">
            <div style="align-self:flex-start;background:#fff;color:#14301f;border-radius:30px 30px 30px 8px;padding:20px 34px">${ask}</div>
            <div style="align-self:flex-end;background:${color};color:${onColor};border-radius:30px 30px 8px 30px;padding:20px 34px">${answer}</div>
            <div style="font-family:var(--font-display);font-weight:900;font-size:38px;color:${color}">聊熟</div>
          </div>
        </div>`;
    },
    { title, ask, answer, color, tint, ink, font, weight, onColor: theme === "brand" ? "#14301f" : "#fff" },
  );
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `public/og/${name}.png` });
}
const icon = await readFile("src/app/icon.svg", "utf8");
for (const [path, size] of [["public/icon-192.png", 192], ["public/icon-512.png", 512], ["src/app/apple-icon.png", 180]]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${icon}`);
  await page.screenshot({ path });
}
await browser.close();
console.log(`${CARDS.length} 張圖已存到 public/og，圖示也換好了`);
