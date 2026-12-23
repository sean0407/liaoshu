import { t } from "@/i18n/app";
import type { MadePage } from "@/lib/ai/page";
import { endOfTaipeiDay, sample, taipeiDay } from "./draft";
import { PAGE_LIMITS, type PageContent, type PageKind } from "./types";

export const TEMPLATE_LIMITS = { topic: 12, gift: 24 } as const;

/** 不用 AI 的做法：把客戶填的主題與禮物套進範本。沒填的格子用範例的字。 */
export function fillTemplate(kind: PageKind, blanks: { topic: string; gift: string; giftUrl?: string }, organizer: string, now = new Date()): MadePage {
  const base = sample(kind, organizer);
  const topic = blanks.topic.trim();
  const gift = blanks.gift.trim();
  let { title, content } = base;
  if (topic || gift) {
    const { title: filledTitle, ...filled } = structuredClone(t.templates[kind](topic || "這件事", gift || content.giftName)) as unknown as { title: string } & Partial<PageContent>;
    title = filledTitle.slice(0, PAGE_LIMITS.title);
    content = { ...content, ...filled };
  }
  // 抽獎沒有禮物連結
  if (kind !== "draw" && blanks.giftUrl) content = { ...content, giftUrl: blanks.giftUrl };
  // 抽獎一定要有截止時間，先放 7 天後
  const endsAt = kind === "draw" ? new Date(endOfTaipeiDay(taipeiDay(now, 7))!).toISOString() : null;
  return { title, locale: "zh-TW", endsAt, content };
}
