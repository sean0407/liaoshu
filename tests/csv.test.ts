import { describe, expect, it } from "vitest";
import { csvCell } from "@/lib/csv";

describe("CSV 匯出", () => {
  it("可能被試算表當成公式的內容前面加單引號", () => {
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvCell("@SUM(A1)")).toBe(`"'@SUM(A1)"`);
    expect(csvCell("-1+2")).toBe(`"'-1+2"`);
  });

  it("公式前面有空白或控制字元時也會擋下", () => {
    expect(csvCell(" =1+1")).toBe(`"' =1+1"`);
    expect(csvCell("\u3000=1+1")).toBe(`"'\u3000=1+1"`);
    expect(csvCell("\u0001@cmd")).toBe(`"'\u0001@cmd"`);
    expect(csvCell("\tabc")).toBe(`"'\tabc"`);
  });

  it("一般文字與國際電話維持原樣", () => {
    expect(csvCell("陳小貓")).toBe(`"陳小貓"`);
    expect(csvCell("+886912345678")).toBe(`"+886912345678"`);
    expect(csvCell("+886 912 345 678")).toBe(`"'+886 912 345 678"`);
    expect(csvCell("a@b.com")).toBe(`"a@b.com"`);
  });
});
