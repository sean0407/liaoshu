import type { PageDraft } from "@/components/pages/page-editor";
import { fixGift, giftsFor, MAKER_IDS, starterPage } from "@/content/starters";
import { t } from "@/i18n/app";
import { PAGE_LIMITS, type PageContent, type PageKind } from "./types";

type Sample = Pick<PageDraft, "title" | "content">;

/** 每種玩法一份可以直接試玩的範例 */
export function sample(kind: PageKind, organizer: string): Sample {
  // 複製一份，編輯時才不會改到共用的範例
  const { title, ...rest } = structuredClone(t.editor.samples[kind]) as unknown as { title: string } & Omit<PageContent, "kind" | "theme" | "organizer" | "giftUrl" | "winners">;
  return { title, content: { ...rest, kind, theme: "leaf", organizer: organizer.slice(0, PAGE_LIMITS.organizer), giftUrl: "", winners: 1 } };
}

/**
 * 換玩法。還是原本的範例時整份換成新玩法的範例；已經改過就保留寫好的字，
 * 只補上新玩法一定要有、目前還空著的部分。
 */
export function switchKind(draft: PageDraft, kind: PageKind): PageDraft {
  const { content } = draft;
  const { organizer, theme } = content;
  // 截止時間跟著玩法走：抽獎一定要有，先放 7 天後；換成別的就拿掉，活動才不會自己關掉
  const endsAt = kind === "draw" ? draft.endsAt || `${taipeiDay(new Date(), 7)}T23:59` : content.kind === "draw" ? "" : draft.endsAt;
  const next = sample(kind, organizer);
  const same = (before: Sample) => draft.title === before.title && stable({ ...content, theme: "", giftUrl: "" }) === stable({ ...before.content, theme: "", giftUrl: "" });
  if (same(sample(content.kind, organizer))) return { ...draft, endsAt, title: next.title, content: { ...next.content, theme, giftUrl: content.giftUrl } };
  // 「我是＿，想辦＿」做出來的草稿也一樣：一個字都還沒改，就整份換成同一個身分的新玩法。
  // 禮物是自己寫的就不算沒改過，換掉會不見
  const who = MAKER_IDS.find((id) => giftsFor(id, content.kind).includes(content.giftName) && same(starterPage({ who: id, kind: content.kind, gift: content.giftName }, organizer)));
  if (who) {
    const made = starterPage(fixGift({ who, kind, gift: content.giftName }), organizer);
    return { ...draft, endsAt, title: made.title, content: { ...made.content, theme, giftUrl: content.giftUrl } };
  }
  const results = kind === "quiz" && content.results.length < 2 ? next.content.results : content.results;
  return {
    ...draft,
    endsAt,
    content: {
      ...content,
      kind,
      results,
      questions: content.questions.map((q) => ({ ...q, options: q.options.map((o) => ({ ...o, result: Math.min(o.result, Math.max(results.length - 1, 0)) })) })),
      rules: kind === "draw" && !content.rules ? next.content.rules : content.rules,
    },
  };
}

/** 轉成可以比較的文字，不管欄位的先後 */
function stable(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
}

/** ISO 時間轉成 datetime-local 用的台灣時間 */
export function toTaipeiInput(iso: string | null): string {
  return iso ? new Date(Date.parse(iso) + 8 * 3600 * 1000).toISOString().slice(0, 16) : "";
}

/** 台灣時間的日期 YYYY-MM-DD；days 是往後幾天 */
export const taipeiDay = (now: Date, days = 0): string => new Date(now.getTime() + 8 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);

/** 台灣時間那一天的 23:59。格式不對或沒有這一天就回 null。 */
export function endOfTaipeiDay(day: string): number | null {
  const time = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T23:59:00+08:00`) : Number.NaN;
  // 2 月 30 日這種日期會被自動進位，換回來對不上就不算
  return Number.isNaN(time) || taipeiDay(new Date(time)) !== day ? null : time;
}
