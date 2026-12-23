import { t } from "@/i18n/app";
import type { MadePage } from "@/lib/ai/page";
import { endOfTaipeiDay, taipeiDay } from "@/lib/pages/draft";
import { PAGE_KINDS, PAGE_LIMITS, type PageContent, type PageKind, type PageTheme } from "@/lib/pages/types";

// 「我是＿，想辦＿，送粉絲＿」這句話可以選的內容。首頁、介紹頁和後台的「做一個活動」共用，
// 所以首頁上玩到的活動，和註冊後拿到的草稿是同一份。

type Option = { label: string; tag: string };

export type Maker = {
  /** 「我是＿」 */
  me: string;
  host: string;
  theme: PageTheme;
  /** 領取與測驗送的東西，和抽獎的獎品 */
  gifts: string[];
  prizes: string[];
  /** 領取、抽獎和果園都問這一題 */
  ask: { prompt: string; options: [Option, Option] };
  /** 之後分別傳給這兩種人的消息 */
  news: [string, string];
  quiz: Pick<PageContent, "intro"> & { title: string; questions: { prompt: string; options: [string, string] }[]; results: [{ title: string; body: string }, { title: string; body: string }] };
};

export const MAKERS = {
  coffee: {
    me: "賣咖啡的",
    host: "巷口咖啡",
    theme: "persimmon",
    gifts: ["沖煮筆記", "九折券"],
    prizes: ["三包濾掛", "手沖壺組"],
    ask: { prompt: "早上第一口，你想喝到？", options: [{ label: "明亮的果酸", tag: "果酸" }, { label: "厚實的可可", tag: "可可" }] },
    news: ["新豆到了，淺焙帶莓果香", "深焙配方回來了"],
    quiz: {
      title: "測測你是哪一種咖啡人",
      intro: "兩題就知道哪一種豆子最合你。",
      questions: [
        { prompt: "早上第一口，你想喝到？", options: ["明亮的果酸", "厚實的可可"] },
        { prompt: "放假的下午，你比較想？", options: ["找一間沒去過的店", "窩在家裡慢慢泡"] },
      ],
      results: [
        { title: "花果派", body: "你喜歡新鮮感，淺焙的花香會讓你眼睛一亮。" },
        { title: "可可派", body: "你要的是踏實的滿足，深焙的堅果香最對味。" },
      ],
    },
  },
  skin: {
    me: "做保養品的",
    host: "小安保養",
    theme: "berry",
    gifts: ["換季保養清單", "試用包折扣碼"],
    prizes: ["旅行保養組", "面膜一盒"],
    ask: { prompt: "洗完臉，最先感覺到？", options: [{ label: "有點緊繃", tag: "乾肌" }, { label: "還是出油", tag: "油肌" }] },
    news: ["新的保濕乳霜上架了", "控油凝露補貨了"],
    quiz: {
      title: "你的肌膚今天想要什麼",
      intro: "兩題看出你現在適合補水還是清爽。",
      questions: [
        { prompt: "洗完臉，最先感覺到？", options: ["有點緊繃", "還是出油"] },
        { prompt: "下午照鏡子，你會想？", options: ["再噴一點保濕", "拿張吸油面紙"] },
      ],
      results: [
        { title: "補水型", body: "先把水分留住，保養少一步也沒關係。" },
        { title: "清爽型", body: "質地輕一點，薄薄擦一層就好。" },
      ],
    },
  },
  sticker: {
    me: "畫貼圖的",
    host: "阿飽插畫",
    theme: "sea",
    gifts: ["手機桌布", "桌曆電子檔"],
    prizes: ["簽名小卡", "一組貼圖"],
    ask: { prompt: "朋友遲到，你會傳？", options: [{ label: "翻白眼的貓", tag: "貓派" }, { label: "沒事的小熊", tag: "熊派" }] },
    news: ["新的貓咪貼圖上架了", "小熊桌曆開賣了"],
    quiz: {
      title: "你是哪種貼圖性格",
      intro: "兩題，看看哪一隻最像你。",
      questions: [
        { prompt: "朋友遲到，你會傳？", options: ["翻白眼的貓", "沒事的小熊"] },
        { prompt: "群組突然安靜，你會？", options: ["丟一張怪圖", "問大家吃飽沒"] },
      ],
      results: [
        { title: "嘴硬心軟貓", body: "嘴上不饒人，其實最記得朋友的事。" },
        { title: "佛系小熊", body: "有你在的群組，吵架都吵不久。" },
      ],
    },
  },
  fit: {
    me: "教健身的",
    host: "阿凱健身",
    theme: "grape",
    gifts: ["七天菜單", "伸展教學"],
    prizes: ["一堂體驗課", "彈力帶組"],
    ask: { prompt: "下班後還剩多少力氣？", options: [{ label: "還能衝", tag: "高強度" }, { label: "只想躺", tag: "伸展" }] },
    news: ["晚上的間歇課開了", "新的伸展課開了"],
    quiz: {
      title: "你適合哪種運動",
      intro: "兩題，找到你撐得下去的那一種。",
      questions: [
        { prompt: "下班後還剩多少力氣？", options: ["還能衝", "只想躺"] },
        { prompt: "運動完你最想要？", options: ["滿身大汗", "全身鬆開"] },
      ],
      results: [
        { title: "爆發型", body: "短時間、高強度，最適合你。" },
        { title: "慢慢來型", body: "從伸展開始，天天做比做得猛重要。" },
      ],
    },
  },
} satisfies Record<string, Maker>;

export type MakerId = keyof typeof MAKERS;
export const MAKER_IDS = Object.keys(MAKERS) as MakerId[];

export type Pick3 = { who: MakerId; kind: PageKind; gift: string };
export const FIRST_PICK: Pick3 = { who: "coffee", kind: "quiz", gift: "沖煮筆記" };

export const giftsFor = (who: MakerId, kind: PageKind): string[] => (kind === "draw" ? MAKERS[who].prizes : MAKERS[who].gifts);

/** 換了身分或玩法時，原本選的禮物不在新的清單裡就換成第一個 */
export const fixGift = (pick: Pick3): Pick3 => (giftsFor(pick.who, pick.kind).includes(pick.gift) ? pick : { ...pick, gift: giftsFor(pick.who, pick.kind)[0] });

/** 首頁選好的內容帶到註冊後用的代號，例如 coffee-quiz-0。只有代號，沒有任何使用者輸入的字 */
export const pickCode = ({ who, kind, gift }: Pick3): string => `${who}-${kind}-${giftsFor(who, kind).indexOf(gift)}`;

/** 代號會經過網址和信件，誰都能改，所以只認得清單裡有的 */
export function readPick(code: unknown): Pick3 | null {
  const [, who, kind, index] = (typeof code === "string" && /^([a-z]+)-([a-z]+)-(\d)$/.exec(code)) || [];
  const maker = MAKER_IDS.find((id) => id === who);
  const found = PAGE_KINDS.find((k) => k === kind);
  const gift = maker && found && giftsFor(maker, found)[Number(index)];
  return gift ? { who: maker, kind: found, gift } : null;
}

const WINNERS = 3;

export function starterPage({ who, kind, gift }: Pick3, organizer?: string, now?: Date): MadePage {
  const maker: Maker = MAKERS[who];
  const tags = maker.ask.options.map((option) => option.tag);
  const quiz = kind === "quiz";
  const ask = [{ prompt: maker.ask.prompt, options: maker.ask.options.map(({ label, tag }) => ({ label, tag, result: 0 })) }];
  return {
    locale: "zh-TW",
    title: quiz ? maker.quiz.title : kind === "draw" ? `抽 ${WINNERS} 位送${gift}` : `${gift}，送給你`,
    // 抽獎一定要有截止時間，先放 7 天後。示範用的不給日期
    endsAt: kind === "draw" && now ? new Date(endOfTaipeiDay(taipeiDay(now, 7))!).toISOString() : null,
    content: {
      kind,
      theme: maker.theme,
      organizer: (organizer ?? maker.host).slice(0, PAGE_LIMITS.organizer),
      intro: quiz ? `${maker.quiz.intro}測完送你${gift}。` : kind === "draw" ? "謝謝你一直都在。回答一題就能參加，每個人都有一次機會。" : `嗨！「${gift}」準備好了，先問你一件事。`,
      questions: quiz ? maker.quiz.questions.map((q) => ({ prompt: q.prompt, options: q.options.map((label, result) => ({ label, tag: "", result })) })) : ask,
      results: quiz ? maker.quiz.results.map((result, i) => ({ ...result, tag: tags[i] })) : [],
      giftName: gift,
      thanks: kind === "draw" ? "登記好了，祝你好運！" : `這是你的「${gift}」，希望你喜歡。`,
      giftUrl: "",
      rules: kind === "draw" ? t.editor.samples.draw.rules : "",
      winners: kind === "draw" ? WINNERS : 1,
    },
  };
}
