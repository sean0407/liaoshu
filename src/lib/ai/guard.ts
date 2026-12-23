// AI 寫好的回覆能不能直接送出。模型自己說「有把握」不算數：引用的句子要真的在商家資料裡，
// 回覆裡的數字與承諾都要出現在引用的句子裡；敏感題目不管模型怎麼判斷，一律由真人確認。
// 寧可多擬草稿，不能多送一則錯的。

export const SENSITIVE_TOPICS = ["refund", "complaint", "partnership", "health", "legal"] as const;
export type SensitiveTopic = (typeof SENSITIVE_TOPICS)[number];
export type DraftReason = "mode" | "sensitive" | "unsure" | "busy";

// 只收下面規則用得到的字
const SIMPLIFIED = "转轉货貨诉訴过過怀懷师師赔賠偿償医醫药藥疗療诈詐骗騙违違报報价價业業赞贊联聯经經销銷采採购購厂廠坏壞损損错錯没沒还還满滿订訂单單换換费費钱錢态態肿腫发發状狀权權举舉个個标標负負责責长長说說话話专專请請给給帮幫谈談讲講协協务務员員怀懷脏髒烂爛伤傷湿濕诊診权權约約场場听聽老板老闆";
const TRADITIONAL = new Map<string, string>();
for (let i = 0; i < SIMPLIFIED.length - 4; i += 2) TRADITIONAL.set(SIMPLIFIED[i], SIMPLIFIED[i + 1]);

/** 比對用：全形轉半形、簡轉繁、拿掉隱形字元，以及夾在中文字之間的空白與標點 */
const normalize = (text: string) =>
  [...text.normalize("NFKC").replace(/\p{Cf}/gu, "")]
    .map((char) => TRADITIONAL.get(char) ?? char)
    .join("")
    .replaceAll("老板", "老闆")
    .replace(/(?<=\p{Script=Han})[\s\p{P}\p{S}]+(?=\p{Script=Han})/gu, "");

const SENSITIVE_WORDS: [SensitiveTopic, RegExp][] = [
  ["legal", /律師|法律|提告|告你們|告妳們|法院|法庭|合約|合同|契約|侵權|著作權|版權|商標|消保|消基會|公平會|檢舉|賠償|求償|違法|違約|詐欺|詐騙|個資|lawyer|attorney|\blegal|lawsuit|\bsue\b|copyright|trademark|contract|fraud|chargeback/i],
  ["health", /過敏|敏感肌|懷孕|孕婦|孕期|哺乳|餵奶|備孕|副作用|療效|治療|治好|醫生|醫師|醫院|看診|吃藥|用藥|藥物|中毒|發炎|紅腫|起疹|濕疹|皮膚炎|氣喘|傷口|刺痛|很癢|會癢|痘|疾病|症狀|糖尿病|高血壓|心臟病|癌|嬰兒|幼兒|寶寶|不舒服|allerg|pregnan|breastfeed|medical|medicine|doctor|side effect|symptom|disease|diabet|cancer|asthma|eczema|\brash|infect|poison|\bitch|sensitive skin/i],
  ["partnership", /合作|報價|業配|贊助|代言|聯名|團購主|開團|批發|經銷|代理|採購|廠商|異業|邀約|互惠|公關品|sponsor|collab|partnership|\bquot(e|ation)|wholesale|distributor|reseller/i],
  ["complaint", /客訴|投訴|抱怨|騙|生氣|失望|傻眼|誇張|態度|很差|太差|超差|好爛|很爛|超爛|太爛|爛掉|發霉|過期|不新鮮|很髒|垃圾|負評|壞掉|壞了|壞的|故障|破損|破掉|瑕疵|損壞|少寄|漏寄|寄錯|送錯|沒收到|沒有收到|還沒到|不滿|不會再買|complain|scam|ripped off|broken|damaged|defect|disappoint|terrible|awful|expired|lost my|never (arrived|received)|wrong item/i],
  ["refund", /退(?!休|伍|燒|步|潮|冰|房時間)|換貨|能換|可以換|想換|要換|取消|刷退|鑑賞期|refund|money back|\breturn(s|ed|ing)?\b|exchange|cancel/i],
];

/** 訊息裡有沒有敏感字眼 */
export function sensitiveTopic(text: string): SensitiveTopic | null {
  const plain = normalize(text);
  return SENSITIVE_WORDS.find(([, words]) => words.test(plain))?.[0] ?? null;
}

const STAFF = "(真人|人工|客服|專人|小編|老闆|店長|主管|負責人)(?!娘|實|模|拍|尺|照|比|秀|版|髮|安裝|到府|配送|送貨|時間|電話)";
const HUMAN = [
  // 整則就是在找人
  new RegExp(`^(請問|請|麻煩|你好|您好|我|想|要|找|轉|接|幫)*${STAFF}(人員|客服)?(在嗎|回覆|回答|處理|服務|幫忙|聯絡我|出來|謝謝|嗎|吧|呢|喔)*$`),
  new RegExp(`(找|轉接?|換|叫|請|給我|需要|想要|我要|幫我接)(你們?的?|妳們?的?|一下|一個|一位|個|位|到|接)*${STAFF}(?!.{0,8}過)`),
  new RegExp(`(跟|和|與)(你們?的?|妳們?的?|一個|一位|個|位)*${STAFF}(本人|人員)?(直接)?(聊|談|講|說話|說一下|對話|聯絡|溝通|通話)(?!過)`),
  /(有人在嗎|有人在回|沒有?人回|都是機器人)/,
  /\b(talk|speak|chat)\s+(to|with)\s+(an?\s+|the\s+|some\s+|your\s+)?(real\s+|live\s+|actual\s+)?(human|person|someone|somebody|agent|representative|rep|manager|owner|staff|support|customer service)\b/i,
  /\b(get|give|need|want)\s+(me\s+)?(an?\s+)?(real\s+|live\s+|actual\s+)?(human|agent|manager|representative)\b(?!\s+(hair|size|body))/i,
  /^\s*(a\s+)?(real\s+|live\s+)?(human|agent|person|representative|operator|customer service|customer support)(\s+(please|pls|plz))?[\s.!?]*$/i,
];
const NOT_HUMAN = /(不用|不要|不想|不需要|不必|不是)(再)?(找|轉|接|跟|叫|給|請)*(真人|人工|客服|專人|小編|老闆|店長|主管)|\b(don't|do not|no)\s+(need|want)\b.*\b(human|agent|person|manager)\b/i;

/** 粉絲說要找真人 */
export function asksForHuman(text: string): boolean {
  const plain = normalize(text).trim().replace(/[\p{P}\p{S}]+$/u, "");
  return !NOT_HUMAN.test(plain) && HUMAN.some((pattern) => pattern.test(plain));
}

/** 只是道謝或說好，忽略也沒關係的那種結尾。帶有不滿、放棄或比較長的都留給商家看。 */
export function harmlessClosing(text: string): boolean {
  const plain = normalize(text);
  const length = plain.replace(/[\s\p{P}\p{S}]/gu, "").length;
  return length <= (/\p{Script=Han}/u.test(plain) ? 14 : 24) && !/不|沒|算了|下次|別|等|\b(no|not|never|won't|don't)\b/i.test(plain);
}

const squash = (text: string) => normalize(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const DIGITS: Record<string, number> = { 零: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 萬: 10000 };
function chineseNumber(text: string): number {
  let [total, digit] = [0, 0];
  for (const char of text) {
    if (char in DIGITS) digit = DIGITS[char];
    else if (UNITS[char] === 10000) [total, digit] = [(total + digit) * 10000, 0];
    else [total, digit] = [total + (digit || 1) * UNITS[char], 0];
  }
  return total + digit;
}
/** 帶單位的中文數字才算：三天、五折、兩千元。「一起」「第一次」這些不算。 */
const CHINESE_NUMBER = /(百分之)?([零一二兩三四五六七八九十百千萬]+)(天|日|號|折|成|元|塊|個月|個工作天|個小時|小時|分鐘|點|年|倍|週(?!休))?/g;

type Quantity = { value: number; clock: boolean };
function quantities(text: string): Quantity[] {
  const plain = normalize(text).replace(/(?<=\d),(?=\d{3})/g, "");
  const digits = [...plain.matchAll(/\d+(\.\d+)?/g)].map((m) => ({ value: Number(m[0]), clock: /^\s*([:點時]|[ap]\.?m)/i.test(plain.slice(m.index + m[0].length)) }));
  const words = [...plain.matchAll(CHINESE_NUMBER)].filter((m) => m[1] || m[3]).map((m) => ({ value: chineseNumber(m[2]), clock: m[3] === "點" }));
  return [...digits, ...words];
}

/** 沒有數字也算承諾的說法。回覆提到哪一種，引用的句子就要有同一種。 */
const PROMISES = [
  /免運|包郵|free (shipping|delivery)/i,
  /免費|不用錢|(?<!feel )\bfree\b(?! (shipping|delivery|to\b))/i,
  /保證|一定會|guarantee/i,
  /全額|補償|compensat/i,
  /現貨|有貨|庫存(充足|還有)|in stock|available now/i,
  /缺貨|沒貨|賣完|sold out|out of stock/i,
  /買.{1,3}送|贈|送[你您妳]|\bgift\b/i,
  /折|半價|特價|% off|discount|half price/i,
];

/** 引用的句子都真的在資料裡，而且回覆裡的數字與承諾都出自引用的句子 */
export function grounded(reply: { text: string; sources: string[] }, facts: string): boolean {
  const known = squash(facts);
  const quotes = reply.sources.filter((quote) => quote.trim());
  if (quotes.length === 0 || quotes.some((quote) => squash(quote).length < 4 || !known.includes(squash(quote)))) return false;
  const quoted = quotes.join("\n");
  const allowed = new Set(quantities(quoted).map((q) => q.value));
  // 18:00 說成下午 6 點也算
  const numbersOk = quantities(reply.text).every((q) => allowed.has(q.value) || (q.clock && ((q.value === 0) || (q.value >= 1 && q.value <= 11 && allowed.has(q.value + 12)))));
  return numbersOk && PROMISES.every((promise) => !promise.test(normalize(reply.text)) || promise.test(normalize(quoted)));
}

const PERSONAL = /[^\s@，。、：:]+@[^\s@，。、]+|\+?\d[\d\s-]{5,}\d|[#＃]\s*[a-z]*\d{3,}|(訂單|單號|包裹|物流).{0,6}\d{3,}|\border\b.{0,6}\d{3,}|\p{Script=Han}{1,4}(先生|小姐|女士)|(地址|住在|住址).{0,4}\p{Script=Han}{2,}[市縣區路街]/iu;

/** 這組問答能不能留著給別的粉絲用：不能帶個人資料，也不能是敏感題 */
export const learnable = (question: string, answer: string, names: (string | null)[]) =>
  [question, answer].every((text) => !PERSONAL.test(text.normalize("NFKC")) && !sensitiveTopic(text) && !names.some((name) => name && name.trim().length >= 2 && text.includes(name.trim())));
