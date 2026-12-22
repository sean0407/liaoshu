import { describe, expect, it } from "vitest";
import { countMentions, matchesCampaign, matchKeywords, pickCampaign, pickPublicReply, type CampaignRule } from "@/lib/engine/match";

const base: CampaignRule = {
  id: "c1",
  post_scope: "all",
  post_ids: [],
  match_mode: "contains_any",
  keywords: ["+1", "我要"],
  exclude_keywords: [],
  min_mentions: 0,
  starts_at: null,
  ends_at: null,
  created_at: "2026-12-01T00:00:00Z",
};
const now = new Date("2026-12-06T12:00:00Z");

describe("關鍵字比對", () => {
  it("全形、大小寫與前後空白都視為相同", () => {
    expect(matchKeywords("contains_any", ["+1"], "  ＋１ 謝謝")).toBe(true);
    expect(matchKeywords("contains_any", ["Link"], "給我 LINK")).toBe(true);
    expect(matchKeywords("exact", ["+1"], "+1 ")).toBe(true);
    expect(matchKeywords("exact", ["+1"], "+1 謝謝")).toBe(false);
  });

  it("contains_all 要全部出現；沒有關鍵字時不觸發", () => {
    expect(matchKeywords("contains_all", ["尺寸", "價格"], "請問尺寸跟價格")).toBe(true);
    expect(matchKeywords("contains_all", ["尺寸", "價格"], "請問尺寸")).toBe(false);
    expect(matchKeywords("contains_any", [], "任何內容")).toBe(false);
    expect(matchKeywords("contains_any", ["  "], "任何內容")).toBe(false);
    expect(matchKeywords("any", [], "任何內容")).toBe(true);
  });

  it("計算標註的不同帳號數", () => {
    expect(countMentions("@amy @bob @amy 快來")).toBe(2);
    expect(countMentions("沒有標註")).toBe(0);
  });
});

describe("活動比對", () => {
  it("指定貼文時，其他貼文的留言不觸發", () => {
    const rule = { ...base, post_scope: "specific" as const, post_ids: ["p1"] };
    expect(matchesCampaign(rule, { text: "+1", postId: "p1", now })).toBe(true);
    expect(matchesCampaign(rule, { text: "+1", postId: "p2", now })).toBe(false);
    expect(matchesCampaign(rule, { text: "+1", postId: null, now })).toBe(false);
  });

  it("排除關鍵字、標註人數與活動期間", () => {
    expect(matchesCampaign({ ...base, exclude_keywords: ["取消"] }, { text: "+1 取消", postId: "p", now })).toBe(false);
    expect(matchesCampaign({ ...base, min_mentions: 2 }, { text: "+1 @amy", postId: "p", now })).toBe(false);
    expect(matchesCampaign({ ...base, min_mentions: 2 }, { text: "+1 @amy @bob", postId: "p", now })).toBe(true);
    expect(matchesCampaign({ ...base, starts_at: "2026-12-07T00:00:00Z" }, { text: "+1", postId: "p", now })).toBe(false);
    expect(matchesCampaign({ ...base, ends_at: "2026-12-06T12:00:00Z" }, { text: "+1", postId: "p", now })).toBe(false);
  });

  it("多個活動都符合時：指定貼文 > 有關鍵字 > 任何留言", () => {
    const any = { ...base, id: "any", match_mode: "any" as const, keywords: [] };
    const keyword = { ...base, id: "kw" };
    const specific = { ...base, id: "sp", post_scope: "specific" as const, post_ids: ["p1"], match_mode: "any" as const };
    expect(pickCampaign([any, keyword, specific], { text: "+1", postId: "p1", now })?.id).toBe("sp");
    expect(pickCampaign([any, keyword, specific], { text: "+1", postId: "p2", now })?.id).toBe("kw");
    expect(pickCampaign([any, keyword, specific], { text: "哈囉", postId: "p2", now })?.id).toBe("any");
    expect(pickCampaign([keyword], { text: "哈囉", postId: "p2", now })).toBeNull();
  });

  it("公開回覆隨機挑選並略過空白", () => {
    expect(pickPublicReply(["", "  "])).toBeNull();
    expect(pickPublicReply(["A", " ", "B"], () => 0.99)).toBe("B");
    expect(pickPublicReply(["A", "B"], () => 0)).toBe("A");
  });
});
