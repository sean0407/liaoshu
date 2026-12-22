import { describe, expect, it } from "vitest";
import { estimateCostUsd } from "@/lib/ai/pricing";

describe("estimateCostUsd", () => {
  it("依各類 token 的價格加總", () => {
    const cost = estimateCostUsd("claude-haiku-5-5", {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      cacheWriteTokens: 1_000_000,
      cacheReadTokens: 1_000_000,
    });
    expect(cost).toBeCloseTo(0.1 + 0.5 + 0.125 + 0.01, 10);
  });

  it("帶日期的模型名稱也認得", () => {
    expect(estimateCostUsd("claude-opus-5-5-20261101", { inputTokens: 1000, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0 })).toBeCloseTo(0.004, 10);
  });

  it("不認得的模型回傳 null", () => {
    expect(estimateCostUsd("some-other-model", { inputTokens: 1, outputTokens: 1, cacheWriteTokens: 0, cacheReadTokens: 0 })).toBeNull();
  });
});
