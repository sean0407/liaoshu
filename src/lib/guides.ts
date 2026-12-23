import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Block, Section } from "@/components/site/rich-text";

// 教學文章。只在建置時讀檔，產生靜態頁面；執行中的網站不會讀。
//
// 只有 src/content/guides 裡、而且寫了核准日期（approved: YYYY-MM-DD）的文章會上線。
// 還沒核准的初稿放在不公開的 .scratch/ux-seo-upgrade/guides，只有本機開發時看得到。
//
// 檔案格式：開頭幾行「欄位: 值」，空一行後是內文。內文可以用 ## 標題、- 條列、1. 步驟、**粗體**、[文字](網址)。

export type Guide = { slug: string; title: string; description: string; /** 相關的功能頁 */ feature: string; approved: string | null; lead: string; sections: Section[] };

export function parseGuide(slug: string, source: string): Guide {
  const [head, ...body] = source.trim().split(/\n\s*\n/);
  const fields = Object.fromEntries(head.split("\n").map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()]));
  for (const name of ["title", "description", "feature"]) if (!fields[name]) throw new Error(`教學文章 ${slug} 少了 ${name}`);
  const sections: Section[] = [{ blocks: [] }];
  for (const part of body) {
    if (part.startsWith("## ")) sections.push({ title: part.slice(3).trim(), blocks: [] });
    else sections.at(-1)!.blocks.push(toBlock(part));
  }
  // 第一段放在標題下面，直接回答問題
  const lead = sections[0].blocks.shift();
  if (typeof lead !== "string") throw new Error(`教學文章 ${slug} 的第一段要直接回答問題`);
  return { slug, title: fields.title, description: fields.description, feature: fields.feature, approved: /^\d{4}-\d{2}-\d{2}$/.test(fields.approved ?? "") ? fields.approved : null, lead, sections: sections.filter((s) => s.title || s.blocks.length > 0) };
}

function toBlock(part: string): Block {
  const lines = part.split("\n");
  if (lines.every((line) => line.startsWith("- "))) return lines.map((line) => line.slice(2));
  const first = /^(\d+)\. /.exec(part);
  if (first && lines.every((line) => /^\d+\. /.test(line))) return { steps: lines.map((line) => line.replace(/^\d+\. /, "")), start: Number(first[1]) };
  return part.replaceAll("\n", "");
}

function readGuides(folder: string): Guide[] {
  const path = join(/* turbopackIgnore: true */ process.cwd(), folder);
  if (!existsSync(path)) return [];
  return readdirSync(path)
    .filter((file) => file.endsWith(".md"))
    .map((file) => parseGuide(file.slice(0, -3), readFileSync(join(path, file), "utf8")));
}

/** 已核准的文章，新的在前 */
export const publishedGuides = (all = readGuides("src/content/guides")): Guide[] =>
  all.filter((guide) => guide.approved).sort((a, b) => b.approved!.localeCompare(a.approved!) || a.slug.localeCompare(b.slug));

/** 頁面用的清單。本機開發時多了初稿，方便審稿 */
export const visibleGuides = (): Guide[] => [...publishedGuides(), ...(process.env.NODE_ENV === "development" ? readGuides(".scratch/ux-seo-upgrade/guides").map((guide) => ({ ...guide, approved: null })) : [])];
