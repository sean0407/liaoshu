// 方案與額度。價格是暫定值，正式販售前請自行調整。
// null 代表不限。

export type PlanId = "free" | "starter" | "pro" | "business";

export type Plan = {
  id: PlanId;
  name: string;
  priceMonthly: number;
  /** 每個平台可連結的真實帳號數（模擬帳號不計入） */
  channels: number | null;
  /** 同時啟用中的留言回覆數 */
  activeCampaigns: number | null;
  /** 每月留言觸發次數 */
  monthlyTriggers: number | null;
  /** 每月 AI 回覆則數 */
  monthlyAiReplies: number;
  /** 每月電子報封數 */
  monthlyEmails: number;
  highlights: string[];
};

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: "free",
    name: "免費版",
    priceMonthly: 0,
    channels: 1,
    activeCampaigns: 1,
    monthlyTriggers: 100,
    monthlyAiReplies: 50,
    monthlyEmails: 1000,
    highlights: ["每個平台 1 個帳號", "1 個啟用中的活動", "每月 100 次留言觸發", "每月 50 則 AI 回覆與草稿"],
  },
  starter: {
    id: "starter",
    name: "入門版",
    priceMonthly: 490,
    channels: 2,
    activeCampaigns: 5,
    monthlyTriggers: null,
    monthlyAiReplies: 300,
    monthlyEmails: 5000,
    highlights: ["每個平台 2 個帳號", "5 個啟用中的活動", "留言觸發不限次數", "每月 300 則 AI 回覆"],
  },
  pro: {
    id: "pro",
    name: "專業版",
    priceMonthly: 1490,
    channels: 5,
    activeCampaigns: null,
    monthlyTriggers: null,
    monthlyAiReplies: 2000,
    monthlyEmails: 20000,
    highlights: ["每個平台 5 個帳號", "活動數不限", "留言觸發不限次數", "每月 2,000 則 AI 回覆"],
  },
  business: {
    id: "business",
    name: "企業版",
    priceMonthly: 3990,
    channels: null,
    activeCampaigns: null,
    monthlyTriggers: null,
    monthlyAiReplies: 10000,
    monthlyEmails: 50000,
    highlights: ["社群帳號不限", "活動數不限", "留言觸發不限次數", "每月 10,000 則 AI 回覆"],
  },
};

export const PLAN_ORDER: PlanId[] = ["free", "starter", "pro", "business"];

/** 每個工作區可建立的模擬帳號數，與方案無關。 */
export const MAX_SIMULATED_CHANNELS = 4;

/** 模擬帳號每月可試用的 AI 回覆則數（會呼叫真的 AI，所以要有上限），與方案無關。超過後改回示範文字。 */
export const SIMULATED_AI_MONTHLY = 50;

/** 每個工作區每月可以用一句話做幾次活動、請 AI 改幾次字，與方案無關。 */
export const PAGE_AI_MONTHLY = 10;
export const REWRITE_AI_MONTHLY = 50;

export function getPlan(id: string | null | undefined): Plan {
  return PLANS[(id as PlanId) ?? "free"] ?? PLANS.free;
}

export function withinLimit(limit: number | null, used: number): boolean {
  return limit === null || used < limit;
}

/** 當月第一天 00:00（台北時間）的 ISO 字串，用來計算當月用量。 */
export function monthStartIso(now: Date = new Date()): string {
  const taipei = new Date(now.getTime() + 8 * 3600 * 1000);
  const start = Date.UTC(taipei.getUTCFullYear(), taipei.getUTCMonth(), 1) - 8 * 3600 * 1000;
  return new Date(start).toISOString();
}

/** 本週一 00:00（台北時間）的 ISO 字串 */
export function weekStartIso(now: Date = new Date()): string {
  const taipei = new Date(now.getTime() + 8 * 3600 * 1000);
  const sinceMonday = (taipei.getUTCDay() + 6) % 7;
  const start = Date.UTC(taipei.getUTCFullYear(), taipei.getUTCMonth(), taipei.getUTCDate() - sinceMonday) - 8 * 3600 * 1000;
  return new Date(start).toISOString();
}

/** 用量計數表的月份鍵：台灣時間當月 1 日（YYYY-MM-01） */
export function monthKey(now: Date = new Date()): string {
  const taipei = new Date(now.getTime() + 8 * 3600 * 1000);
  return `${taipei.getUTCFullYear()}-${String(taipei.getUTCMonth() + 1).padStart(2, "0")}-01`;
}
