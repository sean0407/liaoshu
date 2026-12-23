// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DrawDemo, KindPhone, LineDemo, QuizDemo } from "@/components/site/demos";
import { readPick } from "@/content/starters";

// 介紹頁的互動示範：說的規則要和產品一樣

afterEach(cleanup);
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

describe("介紹頁的示範", () => {
  it("抽獎：按完的按鈕換掉後，焦點跟到下一顆或結果，不會掉回頁首", async () => {
    render(<DrawDemo />);
    const settle = () => new Promise((resolve) => setTimeout(resolve, 40));
    tap(/位粉絲登記$/);
    await settle();
    expect(document.activeElement?.textContent).toBe("開獎");
    tap("開獎");
    await settle();
    expect(document.activeElement?.textContent).toContain("人人看得到");
  });

  it("抽獎：有人登記後名額和獎品就改不了；抽出的人數等於名額，不重複，結果頁遮住名字", () => {
    render(<DrawDemo />);
    tap("名額：3 位");
    tap("5 位");
    tap(/位粉絲登記$/);
    expect(screen.getByRole("button", { name: "名額：5 位" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "獎品：三包濾掛" })).toHaveProperty("disabled", true);
    tap("開獎");
    const people = within(screen.getByRole("list", { name: "示範用的登記名單" })).getAllByRole("listitem");
    const won = people.filter((li) => li.hasAttribute("data-won")).map((li) => li.textContent!);
    expect(new Set(won).size).toBe(5);
    const shown = screen.getByText(/\*\*\*/).textContent!.split("、");
    expect([...shown].sort()).toEqual(won.map((name) => `${name[0]}***`).sort());
    expect(screen.queryByRole("button", { name: "開獎" })).toBeNull();
    expect(screen.getByText(/人人看得到/)).toBeTruthy();
    tap("辦下一場");
    expect(screen.getByRole("button", { name: "名額：5 位" })).toHaveProperty("disabled", false);
  });

  it("測驗：全部答完才有結果，一樣多時算前面那一種；換行業就重來", () => {
    render(<QuizDemo first="skin" />);
    tap("還是出油");
    expect(screen.queryByText(/自動貼上/)).toBeNull();
    tap("再噴一點保濕");
    expect(screen.getByText("自動貼上「乾肌」")).toBeTruthy();
    tap("拿張吸油面紙");
    expect(screen.getByText("自動貼上「油肌」")).toBeTruthy();
    tap("換一個行業：做保養品的");
    tap("教健身的");
    expect(screen.queryByText(/自動貼上/)).toBeNull();
  });

  it("LINE 名單：標籤上的人數就是會用掉的則數", () => {
    render(<LineDemo first="sticker" />);
    expect(screen.getByText("用掉 120 則")).toBeTruthy();
    tap("貓派 40");
    expect(screen.getByText("用掉 40 則")).toBeTruthy();
    expect(screen.getByText("比傳給全部的人省 80 則")).toBeTruthy();
  });

  it("開頭的手機：換行業禮物跟著換，註冊會帶著選好的那一個", () => {
    render(<KindPhone kind="claim" first="skin" line={false} />);
    tap("你是做什麼的：做保養品的");
    tap("教健身的");
    tap("送什麼：七天菜單");
    tap("伸展教學");
    const code = new URL(screen.getByRole("link", { name: "免費做這一個" }).getAttribute("href")!, "http://x").searchParams.get("make");
    expect(readPick(code)).toEqual({ who: "fit", kind: "claim", gift: "伸展教學" });
  });
});
