// 留言比對：純函式。決定一則留言會不會觸發某個活動。

export type MatchMode = "any" | "contains_any" | "contains_all" | "exact";

export type CampaignRule = {
  id: string;
  post_scope: "all" | "specific";
  post_ids: string[];
  match_mode: MatchMode;
  keywords: string[];
  exclude_keywords: string[];
  min_mentions: number;
  starts_at: string | null;
  ends_at: string | null;
  created_at: string;
};

export type CommentInput = {
  text: string;
  postId: string | null;
  now: Date;
};

/** 全形轉半形、轉小寫、去掉頭尾與多餘空白，讓「＋１」「+1 」「 +1」都算同一個口令 */
export function normalizeText(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

export function cleanKeywords(keywords: string[]): string[] {
  const seen = new Set<string>();
  for (const k of keywords) {
    const n = normalizeText(k);
    if (n) seen.add(n);
  }
  return [...seen];
}

export function matchKeywords(mode: MatchMode, keywords: string[], text: string): boolean {
  if (mode === "any") return true;
  const haystack = normalizeText(text);
  const needles = cleanKeywords(keywords);
  if (needles.length === 0) return false;
  switch (mode) {
    case "contains_any":
      return needles.some((k) => haystack.includes(k));
    case "contains_all":
      return needles.every((k) => haystack.includes(k));
    case "exact":
      return needles.some((k) => haystack === k);
  }
}

/** 留言裡標註了幾個不同的帳號（@someone） */
export function countMentions(text: string): number {
  const matches = text.normalize("NFKC").match(/@[A-Za-z0-9._]{1,30}/g) ?? [];
  return new Set(matches.map((m) => m.toLowerCase())).size;
}

export function matchesCampaign(rule: CampaignRule, comment: CommentInput): boolean {
  const now = comment.now.getTime();
  if (rule.starts_at && now < Date.parse(rule.starts_at)) return false;
  if (rule.ends_at && now >= Date.parse(rule.ends_at)) return false;

  if (rule.post_scope === "specific") {
    if (!comment.postId || !rule.post_ids.includes(comment.postId)) return false;
  }

  if (cleanKeywords(rule.exclude_keywords).some((k) => normalizeText(comment.text).includes(k))) {
    return false;
  }
  if (!matchKeywords(rule.match_mode, rule.keywords, comment.text)) return false;
  if (rule.min_mentions > 0 && countMentions(comment.text) < rule.min_mentions) return false;
  return true;
}

/**
 * 一則留言只觸發一個活動。多個活動都符合時的優先順序：
 * 指定貼文的活動 > 有設關鍵字的活動 > 任何留言都觸發的活動；同級取較新建立的。
 */
export function pickCampaign<T extends CampaignRule>(rules: T[], comment: CommentInput): T | null {
  const score = (r: CampaignRule) => (r.post_scope === "specific" ? 2 : 0) + (r.match_mode === "any" ? 0 : 1);
  const matched = rules.filter((r) => matchesCampaign(r, comment));
  matched.sort((a, b) => score(b) - score(a) || Date.parse(b.created_at) - Date.parse(a.created_at));
  return matched[0] ?? null;
}

/** 從多則公開回覆裡隨機挑一則，避免每則留言回一模一樣的話被平台當成洗版 */
export function pickPublicReply(replies: string[], random: () => number = Math.random): string | null {
  const usable = replies.map((r) => r.trim()).filter(Boolean);
  if (usable.length === 0) return null;
  return usable[Math.floor(random() * usable.length)] ?? usable[0];
}
