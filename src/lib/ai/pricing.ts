// AI 模型價格（美元／每百萬 tokens），只用來在平台後台估算成本，不影響收費。
// 來源：Claude API 定價頁（2026-12-12 查詢），價格調整時改這裡。
// Haiku 5.5 的提示超過 10 萬 tokens 時價格較高；商家知識上限 2 萬字，不會到那個長度，這裡只列一般價格。

export type ModelPrice = { input: number; cacheWrite: number; cacheRead: number; output: number };

const PRICES: { prefix: string; price: ModelPrice }[] = [
  { prefix: "claude-opus-5-5", price: { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 } },
  { prefix: "claude-sonnet-5-5", price: { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 } },
  { prefix: "claude-haiku-5-5", price: { input: 0.1, cacheWrite: 0.125, cacheRead: 0.01, output: 0.5 } },
];

export type TokenTotals = { inputTokens: number; outputTokens: number; cacheWriteTokens: number; cacheReadTokens: number };

/** 估算美元成本；不認得的模型回傳 null（畫面顯示「無價格資料」） */
export function estimateCostUsd(model: string, t: TokenTotals): number | null {
  const price = PRICES.find((p) => model.startsWith(p.prefix))?.price;
  if (!price) return null;
  return (
    (t.inputTokens * price.input +
      t.cacheWriteTokens * price.cacheWrite +
      t.cacheReadTokens * price.cacheRead +
      t.outputTokens * price.output) /
    1_000_000
  );
}

/** 最貴的估法：輸入全部寫進快取。不認得的模型用價格表裡最貴的，寧可高估。 */
export function highestCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const known = PRICES.find((p) => model.startsWith(p.prefix));
  const prices = known ? [known.price] : PRICES.map((p) => p.price);
  return Math.max(...prices.map((price) => (inputTokens * Math.max(price.input, price.cacheWrite) + outputTokens * price.output) / 1_000_000));
}
