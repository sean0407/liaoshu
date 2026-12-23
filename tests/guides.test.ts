import { describe, expect, it } from "vitest";
import { parseGuide, publishedGuides } from "@/lib/guides";

const source = (approved = "") => `title: 標題\ndescription: 說明\nfeature: /quiz${approved && `\napproved: ${approved}`}\n\n第一段直接回答。\n\n## 小標\n\n- 一\n- **二**\n\n內文\n\n4. 接著編號\n5. 下一個\n`;

describe("教學文章", () => {
  it("讀得懂標題、條列和接續的編號，第一段放在最前面", () => {
    expect(parseGuide("a", source())).toEqual({
      slug: "a", title: "標題", description: "說明", feature: "/quiz", approved: null, lead: "第一段直接回答。",
      sections: [{ title: "小標", blocks: [["一", "**二**"], "內文", { steps: ["接著編號", "下一個"], start: 4 }] }],
    });
    expect(() => parseGuide("a", "title: 只有標題\n\n內文")).toThrow("description");
  });

  it("沒有核准日期，或日期寫錯，就不上線；新的在前", () => {
    const guides = [["draft", ""], ["wrong", "好"], ["old", "2027-01-05"], ["new", "2027-01-12"]].map(([slug, approved]) => parseGuide(slug, source(approved)));
    expect(publishedGuides(guides).map((g) => g.slug)).toEqual(["new", "old"]);
  });
});
