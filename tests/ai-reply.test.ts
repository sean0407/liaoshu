import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 換掉 Anthropic SDK 的 messages.create，檢查 token 用量的對應與解析失敗時的處理。
const create = vi.fn();
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create };
  },
}));

const { generateAiReply, DEFAULT_AI_MODEL } = await import("@/lib/ai/reply");

const input = { channelName: "測試店", persona: "", knowledge: "營業時間 10-18", history: [{ role: "user" as const, text: "幾點開" }] };

function response(text: string, usage: Record<string, number | null> = {}) {
  return {
    model: "claude-haiku-5-5-20261101",
    content: [{ type: "text", text }],
    usage: { input_tokens: 50, output_tokens: 20, cache_creation_input_tokens: null, cache_read_input_tokens: 800, ...usage },
  };
}

describe("generateAiReply", () => {
  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    vi.stubEnv("AI_MODEL", "");
    create.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("預設用 Haiku，回傳回覆與 token 用量（快取欄位為 null 時當 0）", async () => {
    create.mockResolvedValue(response(JSON.stringify({ reply: " 10 點開 ", handoff: false })));
    const result = await generateAiReply(input);
    expect(create.mock.calls[0][0].model).toBe(DEFAULT_AI_MODEL);
    expect(DEFAULT_AI_MODEL).toBe("claude-haiku-5-5");
    expect(result).toEqual({
      text: "10 點開",
      handoff: false,
      usage: { model: "claude-haiku-5-5-20261101", inputTokens: 50, outputTokens: 20, cacheWriteTokens: 0, cacheReadTokens: 800 },
    });
  });

  it("AI_MODEL 可以換模型", async () => {
    vi.stubEnv("AI_MODEL", "claude-sonnet-5-5");
    create.mockResolvedValue(response(JSON.stringify({ reply: "好", handoff: false })));
    await generateAiReply(input);
    expect(create.mock.calls[0][0].model).toBe("claude-sonnet-5-5");
  });

  it("輸出不是合法 JSON（被截斷或拒答）時不丟錯，回空回覆但帶用量", async () => {
    create.mockResolvedValue(response('{"reply": "我們', { output_tokens: 1024 }));
    const result = await generateAiReply(input);
    expect(result).toMatchObject({ text: "", handoff: false, usage: { outputTokens: 1024 } });
  });

  it("回覆全是空白時回空回覆但帶用量", async () => {
    create.mockResolvedValue(response(JSON.stringify({ reply: "   ", handoff: true })));
    const result = await generateAiReply(input);
    expect(result).toMatchObject({ text: "", handoff: false });
    expect(result?.usage).toBeDefined();
  });

  it("沒有設定金鑰時不呼叫模型", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await generateAiReply(input)).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });
});
