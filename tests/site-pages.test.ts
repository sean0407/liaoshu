import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HELP, HELP_GROUPS } from "@/content/help";
import { FEATURE_PAGES } from "@/content/site-pages";
import { helpTopicOf, SECTIONS, SETTINGS } from "@/lib/menu";
import { MAX_QUESTIONS, PAGE_LIMITS } from "@/lib/pages/types";

// 對外頁面寫的功能與數字要和產品一致

const all = JSON.stringify([FEATURE_PAGES, HELP]);
const page = (path: string) => JSON.stringify(FEATURE_PAGES.find((p) => p.path === path));

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? sources(join(dir, f.name)) : /\.tsx?$/.test(f.name) ? [readFileSync(join(dir, f.name), "utf8")] : []));

describe("對外頁面和產品一致", () => {
  it("寫到的上限就是產品的上限", () => {
    expect(page("/quiz")).toContain(`最多 ${MAX_QUESTIONS.quiz} 題、${PAGE_LIMITS.results} 種結果`);
    expect(page("/gift")).toContain(`最多 ${MAX_QUESTIONS.claim} 題，每題 2 到 ${PAGE_LIMITS.options} 個選項`);
    expect(page("/online-draw")).toContain(`名額最多 ${PAGE_LIMITS.winners} 位`);
    expect(page("/online-draw")).toContain(`最多可以放 ${MAX_QUESTIONS.draw} 個問題`);
  });

  it("說明裡提到的按鈕，畫面上真的有", () => {
    const code = [...sources("src/i18n"), ...sources("src/components"), ...sources("src/app")].join("\n");
    // 只看說明中心：粗體是按鈕或畫面上的字
    const outside = ["Instagram 個人簡介", "限時動態", "貼文", "LINE 官方帳號", "兩組代碼對不起來", "Webhook 還沒打開", "這個官方帳號接著別的工具", "活動登記或粉絲名單滿了", "電子報封數用完", "AI 次數用完"];
    const labels = [...JSON.stringify(HELP).matchAll(/\*\*(.+?)\*\*/g)].map((m) => m[1]).filter((label) => !outside.includes(label));
    expect(labels.length).toBeGreaterThan(20);
    for (const label of labels) expect(code.includes(label), label).toBe(true);
  });

  it("不說做不到的事：抽獎不是從留言抽，IG 與 FB 標明尚未開通", () => {
    expect(page("/online-draw")).toContain("不是從留言裡抽");
    expect(JSON.stringify(HELP.find((h) => h.slug === "auto-reply"))).toContain("尚未開通");
    expect(all).not.toMatch(/保證|第一名|最強|\d+ ?(萬|位)(商家|創作者|用戶)/);
  });

  it("後台每一頁都有對應的說明，沒有重複或遺漏的分類", () => {
    const slugs = HELP.map((h) => h.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const group of HELP_GROUPS) expect(HELP.some((h) => h.group === group), group).toBe(true);
    for (const { href, tabs } of [...SECTIONS, SETTINGS]) for (const path of [href, ...tabs.map((tab) => tab.href)]) expect(slugs, path).toContain(helpTopicOf(path));
  });
});
