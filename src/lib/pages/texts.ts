import { t } from "@/i18n/app";
import { PAGE_LIMITS, type PageContent } from "./types";

// 活動頁上每一段看得到的文字，都有一個固定的位置代號（例如 questions.0.options.1.label）。
// 預覽上點哪句改哪句、請 AI 改一段、檢查還沒填的地方，都用同一份清單。

type Texts = { title: string; content: PageContent };
export type PageText = { key: string; label: string; value: string; max: number; long?: boolean; url?: boolean; /** 改這一段之前要知道的事 */ hint?: string };

const text = t.editor;

/** 依照粉絲看到的順序列出所有文字 */
export function listTexts({ title, content }: Texts): PageText[] {
  const { questions, results, kind } = content;
  const draw = kind === "draw";
  return [
    { key: "organizer", label: text.organizer, value: content.organizer, max: PAGE_LIMITS.organizer, hint: text.organizerHint },
    { key: "title", label: text.title, value: title, max: PAGE_LIMITS.title },
    { key: "intro", label: text.intro, value: content.intro, max: PAGE_LIMITS.text, long: true },
    ...(draw ? [{ key: "rules", label: text.rules, value: content.rules, max: PAGE_LIMITS.rules, long: true, hint: text.rulesHint }] : []),
    ...questions.flatMap((question, qi) => [
      { key: `questions.${qi}.prompt`, label: text.question(qi + 1), value: question.prompt, max: PAGE_LIMITS.text, long: true },
      ...question.options.map((option, oi) => ({ key: `questions.${qi}.options.${oi}.label`, label: text.option(oi + 1), value: option.label, max: PAGE_LIMITS.option })),
    ]),
    ...(kind === "quiz"
      ? results.flatMap((result, ri) => [
          { key: `results.${ri}.title`, label: text.resultTitle(ri + 1), value: result.title, max: PAGE_LIMITS.resultTitle },
          { key: `results.${ri}.body`, label: text.resultBody(ri + 1), value: result.body, max: PAGE_LIMITS.text, long: true },
        ])
      : []),
    { key: "giftName", label: draw ? text.prize : text.giftName, value: content.giftName, max: PAGE_LIMITS.gift },
    { key: "thanks", label: draw ? text.drawThanks : text.thanks, value: content.thanks, max: PAGE_LIMITS.text, long: true, hint: draw ? undefined : text.thanksHint },
    ...(draw ? [] : [{ key: "giftUrl", label: text.giftUrl, value: content.giftUrl, max: 500, url: true, hint: text.giftUrlHint }]),
  ];
}

export const findText = (page: Texts, key: string): PageText | undefined => listTexts(page).find((item) => item.key === key);

function setPath(value: unknown, path: string[], next: string): unknown {
  if (path.length === 0) return next;
  const [head, ...rest] = path;
  if (Array.isArray(value)) return value.map((item, i) => (String(i) === head ? setPath(item, rest, next) : item));
  const object = value as Record<string, unknown>;
  return { ...object, [head]: setPath(object[head], rest, next) };
}

/** 只換掉一段文字，其他內容原封不動。代號不存在時回傳原本的內容。 */
export function setText<T extends Texts>(page: T, key: string, value: string): T {
  if (!findText(page, key)) return page;
  return key === "title" ? { ...page, title: value } : { ...page, content: setPath(page.content, key.split("."), value) as PageContent };
}

/** AI 不知道的事（折扣碼、日期、金額）會留成【填：折扣碼】，沒填完不能上線。少了右括號、空白或半形括號也算沒填。 */
const BLANK = /[【[]填[：:]\s*([^】\]\n]*)/g;

export type Blank = { key: string; label: string; what: string };
export const findBlanks = (page: Texts): Blank[] =>
  listTexts(page).flatMap(({ key, label, value }) => [...value.matchAll(BLANK)].map((match) => ({ key, label, what: match[1].trim().slice(0, 40) || label })));
