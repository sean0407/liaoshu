import { z } from "zod";
import { t } from "@/i18n/app";

// 互動活動頁的內容格式。編輯器、公開頁與伺服器共用，這裡不碰資料庫。

export const PAGE_LIMITS = {
  title: 60, organizer: 40, text: 300, options: 4, option: 40, gift: 40, tag: 30, results: 4, resultTitle: 30, rules: 2000, winners: 100,
} as const;

/** 玩法：限時領取、測驗、抽獎 */
export const PAGE_KINDS = ["claim", "quiz", "draw"] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

/** 每種玩法最多幾題 */
export const MAX_QUESTIONS: Record<PageKind, number> = { claim: 3, quiz: 8, draw: 3 };

export const PAGE_THEMES = ["leaf", "persimmon", "berry", "sea", "grape"] as const;
export type PageTheme = (typeof PAGE_THEMES)[number];

export const PAGE_LOCALES = ["zh-TW", "en"] as const;
export type PageLocale = (typeof PAGE_LOCALES)[number];

const line = (name: string, max: number) => z.string().trim().min(1, t.pageErrors.required(name)).max(max, t.pageErrors.tooLong(name, max));

const httpUrl = z
  .string()
  .trim()
  .max(500, t.pageErrors.tooLong(t.editor.giftUrl, 500))
  .refine((value) => {
    if (!value) return true;
    try {
      return ["https:", "http:"].includes(new URL(value).protocol);
    } catch {
      return false;
    }
  }, t.pageErrors.badUrl);

export const optionSchema = z.object({
  label: line(t.pageErrors.optionLabel, PAGE_LIMITS.option),
  /** 選了這個答案的粉絲會貼上的標籤，可留空 */
  tag: z.string().trim().max(PAGE_LIMITS.tag, t.pageErrors.tooLong(t.pageErrors.tag, PAGE_LIMITS.tag)).default(""),
  /** 測驗用：選這個答案會往第幾個結果加一分 */
  result: z.number().int().min(0).max(PAGE_LIMITS.results - 1).default(0),
});

/** 測驗的一種結果，得分最高的那一個會顯示給粉絲 */
export const resultSchema = z.object({
  title: line(t.pageErrors.resultTitle, PAGE_LIMITS.resultTitle),
  body: line(t.pageErrors.resultBody, PAGE_LIMITS.text),
  tag: z.string().trim().max(PAGE_LIMITS.tag, t.pageErrors.tooLong(t.pageErrors.tag, PAGE_LIMITS.tag)).default(""),
});

export const questionSchema = z.object({
  prompt: line(t.pageErrors.question, PAGE_LIMITS.text),
  options: z.array(optionSchema).min(2, t.pageErrors.fewOptions).max(PAGE_LIMITS.options),
});

const contentShape = z.object({
  kind: z.enum(PAGE_KINDS),
  theme: z.enum(PAGE_THEMES),
  organizer: line(t.editor.organizer, PAGE_LIMITS.organizer),
  intro: line(t.editor.intro, PAGE_LIMITS.text),
  questions: z.array(questionSchema),
  /** 測驗的結果，其他玩法不使用 */
  results: z.array(resultSchema).max(PAGE_LIMITS.results).default([]),
  giftName: line(t.editor.giftName, PAGE_LIMITS.gift),
  thanks: line(t.editor.thanks, PAGE_LIMITS.text),
  /** 只有驗證過信箱的粉絲看得到 */
  giftUrl: httpUrl,
  /** 抽獎規則與名額，其他玩法不使用 */
  rules: z.string().trim().max(PAGE_LIMITS.rules, t.pageErrors.tooLong(t.editor.rules, PAGE_LIMITS.rules)).default(""),
  winners: z.number(t.pageErrors.badWinners).int(t.pageErrors.badWinners).min(1, t.pageErrors.badWinners).max(PAGE_LIMITS.winners, t.pageErrors.badWinners).default(1),
});

/** 粉絲確認信箱後才拿得到的部分 */
export const giftSchema = contentShape.pick({ giftName: true, thanks: true, giftUrl: true });

export const pageContentSchema = contentShape.superRefine((content, ctx) => {
  const problem = (message: string) => ctx.addIssue({ code: "custom", message });
  if (content.questions.length > MAX_QUESTIONS[content.kind]) problem(t.pageErrors.tooManyQuestions(MAX_QUESTIONS[content.kind]));
  if (content.kind === "quiz") {
    if (content.questions.length === 0) problem(t.pageErrors.quizQuestion);
    if (content.results.length < 2) problem(t.pageErrors.fewResults);
    else if (content.questions.some((q) => q.options.some((o) => o.result >= content.results.length))) problem(t.pageErrors.badResult);
  }
  if (content.kind === "draw" && !content.rules) problem(t.pageErrors.required(t.editor.rules));
});

export type PageContent = z.infer<typeof pageContentSchema>;

/** 清掉目前玩法用不到的欄位。編輯器已經看不到它們，留著沒填完的內容會讓活動存不了。 */
export function tidyContent(content: PageContent): PageContent {
  return {
    ...content,
    results: content.kind === "quiz" ? content.results : [],
    rules: content.kind === "draw" ? content.rules : "",
    winners: content.kind === "draw" ? content.winners : 1,
    giftUrl: content.kind === "draw" ? "" : content.giftUrl,
  };
}
export type PageQuestion = z.infer<typeof questionSchema>;

/** 公開頁拿得到的內容：不含禮物連結、領取的話與標籤 */
export type PublicPage = {
  slug: string;
  title: string;
  locale: PageLocale;
  /** 內容版本。粉絲打開後商家又改了內容，送出時會要求重新整理 */
  revision: string;
  kind: PageKind;
  /** 截止時間（ISO），沒有就是 null */
  endsAt: string | null;
  theme: PageTheme;
  organizer: string;
  intro: string;
  questions: { prompt: string; options: string[] }[];
  giftName: string;
  /** 測驗：每一題的每個選項各往哪個結果加分，以及結果的內容 */
  quiz: { scores: number[][]; results: { title: string; body: string }[] } | null;
  draw: { rules: string; winners: number } | null;
};

export const PLATFORM_NAME = { instagram: "Instagram", facebook: "Facebook" } as const;

export function toPublicPage(row: {
  slug: string;
  title: string;
  locale: string;
  updated_at: string;
  ends_at: string | null;
  content: PageContent;
}): PublicPage {
  const { content } = row;
  return {
    slug: row.slug,
    title: row.title,
    locale: readLocale(row.locale),
    revision: row.updated_at,
    kind: content.kind,
    endsAt: row.ends_at,
    theme: content.theme,
    organizer: content.organizer,
    intro: content.intro,
    questions: content.questions.map((q) => ({ prompt: q.prompt, options: q.options.map((o) => o.label) })),
    giftName: content.giftName,
    quiz:
      content.kind === "quiz"
        ? { scores: content.questions.map((q) => q.options.map((o) => o.result)), results: content.results.map(({ title, body }) => ({ title, body })) }
        : null,
    draw: content.kind === "draw" ? { rules: content.rules, winners: content.winners } : null,
  };
}

/** 測驗結果：得分最高的那一個；同分時取排在前面的 */
export function quizResult(scores: number[][], picks: number[], results: number): number {
  const totals = Array<number>(results).fill(0);
  picks.forEach((pick, i) => {
    const target = scores[i]?.[pick];
    if (target !== undefined && target < results) totals[target] += 1;
  });
  return totals.indexOf(Math.max(...totals));
}

export function readLocale(value: string): PageLocale {
  return (PAGE_LOCALES as readonly string[]).includes(value) ? (value as PageLocale) : "zh-TW";
}

export type Answer = { question: string; answer: string };

/** 把粉絲選的選項編號換成文字與標籤；數量或編號對不上時回傳 null。測驗的標籤跟著結果走，不看選項的標籤。 */
export function resolveAnswers(content: Pick<PageContent, "kind" | "questions" | "results">, picks: number[]): { answers: Answer[]; tags: string[] } | null {
  const { questions, results } = content;
  if (picks.length !== questions.length) return null;
  const answers: Answer[] = [];
  const tags: string[] = [];
  for (const [i, question] of questions.entries()) {
    const option = question.options[picks[i]];
    if (!option) return null;
    answers.push({ question: question.prompt, answer: option.label });
    if (option.tag && content.kind !== "quiz") tags.push(option.tag);
  }
  if (content.kind === "quiz") {
    const result = results[quizResult(questions.map((q) => q.options.map((o) => o.result)), picks, results.length)];
    if (!result) return null;
    answers.push({ question: t.pages.quizResult, answer: result.title });
    if (result.tag) tags.push(result.tag);
  }
  return { answers, tags };
}

/** 這些信箱服務會把 + 後面的字送到同一個信箱 */
const PLUS_DOMAINS = new Set(["gmail.com", "outlook.com", "hotmail.com", "live.com", "icloud.com", "me.com", "proton.me", "protonmail.com"]);

/**
 * 判斷是不是同一個信箱用的值，避免同一人用變化寫法重複參加。
 * 只處理確定規則的服務；其他網域照原樣，寧可少合併也不要把兩個人併成一個。
 */
export function emailKey(email: string): string {
  const at = email.lastIndexOf("@");
  let local = email.slice(0, at);
  let domain = email.slice(at + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (PLUS_DOMAINS.has(domain)) local = local.split("+")[0] || local;
  if (domain === "gmail.com") local = local.replaceAll(".", "") || local;
  return `${local}@${domain}`;
}
