// @vitest-environment jsdom
import { Activity, act } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CampaignEditor, type CampaignDraft } from "@/components/campaign-editor";
import { ClaimGift } from "@/components/pages/claim-gift";
import { DrawPanel } from "@/components/pages/draw-panel";
import { FanHarvest } from "@/components/pages/fan-harvest";
import { PageChat } from "@/components/pages/page-chat";
import { PageEditor, type PageDraft } from "@/components/pages/page-editor";
import { pageInstead } from "@/components/pager";
import { t } from "@/i18n/app";
import { sample } from "@/lib/pages/draft";
import type { DrawRecord } from "@/lib/pages/lists";
import type { PublicPage } from "@/lib/pages/types";

// 活動頁、領取頁與編輯器的操作行為。伺服器動作換成假的，用 <Activity> 模擬 Next.js 切頁時把前一頁藏起來保留。

const calls = vi.hoisted(() => ({
  save: vi.fn(),
  status: vi.fn(),
  submit: vi.fn(),
  confirm: vi.fn(),
  draw: vi.fn(),
  saveCampaign: vi.fn(),
  replace: vi.fn(),
}));
vi.mock("@/app/actions/pages", () => ({ savePageAction: calls.save, setPageStatusAction: calls.status, deletePageAction: vi.fn(), drawWinnersAction: calls.draw }));
vi.mock("@/app/actions/public-page", () => ({ submitEntryAction: calls.submit, confirmEntryAction: calls.confirm }));
vi.mock("@/app/actions/campaigns", () => ({ saveCampaignAction: calls.saveCampaign, setCampaignStatusAction: vi.fn(async () => ({ ok: true })), deleteCampaignAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: calls.replace, refresh: vi.fn(), push: vi.fn() }) }));

const DRAFT: PageDraft = {
  id: null,
  status: "draft",
  title: "範例活動",
  locale: "zh-TW",
  tags: "",
  endsAt: "",
  url: null,
  content: {
    kind: "claim",
    theme: "leaf",
    organizer: "小安",
    intro: "嗨",
    questions: [{ prompt: "膚質？", options: ["油", "乾", "混合"].map((label) => ({ label, tag: label, result: 0 })) }],
    results: [],
    rules: "",
    winners: 1,
    giftName: "教學",
    thanks: "謝謝",
    giftUrl: "",
  },
};
const PAGE: PublicPage = {
  slug: "abc123",
  title: "活動",
  locale: "zh-TW",
  revision: "r1",
  kind: "claim",
  endsAt: null,
  quiz: null,
  draw: null,
  theme: "leaf",
  organizer: "小安",
  intro: "嗨",
  questions: [
    { prompt: "第一題", options: ["甲", "乙"] },
    { prompt: "第二題", options: ["丙", "丁"] },
  ],
  giftName: "教學",
};

const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => act(async () => void fireEvent.click(button(name)));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
function later<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve: (value: T) => act(async () => resolve(value)) };
}

beforeEach(() => {
  for (const fn of Object.values(calls)) fn.mockReset();
  window.matchMedia = vi.fn().mockReturnValue({ matches: true });
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn() as typeof Element.prototype.scrollTo;
  window.confirm = () => true;
});
afterEach(cleanup);

describe("編輯活動", () => {
  it("做完一個活動再做下一個，是新的一份，不會改到前一個", async () => {
    calls.save.mockResolvedValueOnce({ ok: true, message: "已儲存。", id: "first" }).mockResolvedValueOnce({ ok: true, message: "已儲存。", id: "second" });
    const view = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <PageEditor initial={DRAFT} />
      </Activity>
    );
    const { rerender } = render(view("visible"));
    type("活動名稱", "第一個活動");
    await click("儲存");
    expect(calls.replace).toHaveBeenCalledWith("/app/pages/first?done=saved");
    await act(async () => rerender(view("hidden")));
    await act(async () => rerender(view("visible")));
    expect(screen.getByLabelText("活動名稱")).toHaveProperty("value", "範例活動");
    expect(screen.queryByRole("button", { name: "刪除活動" })).toBeNull();
    await click("儲存");
    expect(calls.save.mock.calls.map(([input]) => input.id)).toEqual([null, null]);
  });

  it("還沒存的內容，切走再回來仍然保留", async () => {
    const view = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <PageEditor initial={DRAFT} />
      </Activity>
    );
    const { rerender } = render(view("visible"));
    type("活動名稱", "寫到一半");
    await act(async () => rerender(view("hidden")));
    await act(async () => rerender(view("visible")));
    expect(screen.getByLabelText("活動名稱")).toHaveProperty("value", "寫到一半");
  });

  it("前一個活動的編輯頁還留著時，儲存的是眼前這一個", async () => {
    calls.save.mockResolvedValue({ ok: true, message: "已儲存。", id: "b" });
    render(
      <>
        <Activity mode="hidden">
          <PageEditor initial={{ ...DRAFT, id: "a", title: "活動 A" }} />
        </Activity>
        <PageEditor initial={{ ...DRAFT, id: "b", title: "活動 B" }} />
      </>,
    );
    fireEvent.change(screen.getAllByLabelText("活動名稱").at(-1)!, { target: { value: "活動 B2" } });
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: "儲存" }).at(-1)!));
    expect(calls.save).toHaveBeenCalledTimes(1);
    expect(calls.save.mock.calls[0][0]).toMatchObject({ id: "b", title: "活動 B2" });
  });

  it("儲存還沒完成時繼續打字，新的字會留著並顯示還沒儲存", async () => {
    const answer = later<object>();
    calls.save.mockReturnValue(answer.promise);
    render(<PageEditor initial={{ ...DRAFT, id: "a", status: "live" }} />);
    type("活動名稱", "新名稱");
    await click("儲存");
    type("禮物名稱", "後來改的禮物");
    await answer.resolve({ ok: true, message: "已儲存，活動頁已經更新。", id: "a" });
    expect(screen.getByLabelText("禮物名稱")).toHaveProperty("value", "後來改的禮物");
    expect(screen.getByText("有還沒儲存的修改")).toBeTruthy();
    expect(screen.queryByText(/已儲存/)).toBeNull();
  });

  it("新活動第一次上線遇到寄信沒設定，換頁後看得到原因", async () => {
    calls.save.mockResolvedValue({ ok: true, message: "已儲存。", id: "new-1" });
    calls.status.mockResolvedValue({ ok: false, error: t.editor.mailNotReady });
    render(<PageEditor initial={DRAFT} />);
    await click("儲存並上線");
    expect(calls.replace).toHaveBeenCalledWith("/app/pages/new-1?done=mail");
    cleanup();
    render(<PageEditor initial={{ ...DRAFT, id: "new-1" }} outcome="mail" />);
    expect(screen.getByText(t.editor.mailNotReady)).toBeTruthy();
  });

  it("暫停中改了內容，重新上線前會先存好；沒改就只換狀態", async () => {
    calls.save.mockResolvedValue({ ok: true, message: "已儲存。", id: "a" });
    calls.status.mockResolvedValue({ ok: true, message: "上線了！" });
    const { unmount } = render(<PageEditor initial={{ ...DRAFT, id: "a", status: "paused" }} />);
    type("禮物名稱", "新禮物");
    await click("儲存並重新上線");
    expect(calls.save.mock.calls[0][0].content.giftName).toBe("新禮物");
    expect(calls.status).toHaveBeenCalledWith("a", "live");
    unmount();
    calls.save.mockClear();
    render(<PageEditor initial={{ ...DRAFT, id: "a", status: "paused" }} />);
    await click("重新上線");
    expect(calls.save).not.toHaveBeenCalled();
  });

  it("上線那一步斷線後再按一次，更新的是同一個活動", async () => {
    calls.save.mockResolvedValue({ ok: true, message: "已儲存。", id: "first" });
    calls.status.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ ok: true, message: "上線了！" });
    render(<PageEditor initial={DRAFT} />);
    await click("儲存並上線");
    await click("儲存並上線");
    expect(calls.save.mock.calls.map(([input]) => input.id)).toEqual([null, "first"]);
  });

  it("試玩選了某個選項後把它刪掉，預覽會重來，不會留下空白的回答", async () => {
    const { container } = render(<PageEditor initial={DRAFT} />);
    const phone = within(container.querySelector<HTMLElement>(".phone")!);
    await act(async () => void fireEvent.click(phone.getByRole("button", { name: "混合" })));
    await click("移除選項 3");
    expect(phone.getByRole("button", { name: "油" })).toBeTruthy();
    expect(container.querySelector(".phone .fan-bubble-me")).toBeNull();
  });
});

describe("三種玩法", () => {
  it("換成測驗後可以指定選項偏向哪種結果；移除結果時選項跟著調整", async () => {
    calls.save.mockResolvedValue({ ok: true, id: "q" });
    render(<PageEditor initial={{ ...DRAFT, ...sample("quiz", "小安") }} />);
    fireEvent.change(screen.getAllByLabelText("選項 1 偏向的結果")[0], { target: { value: "1" } });
    await click("加一種結果");
    type("結果 3 的名稱", "第三派");
    type("結果 3 的說明", "說明");
    fireEvent.change(screen.getAllByLabelText("選項 2 偏向的結果")[1], { target: { value: "2" } });
    await click("移除結果 1");
    await click("儲存");
    const { content } = calls.save.mock.calls[0][0];
    expect(content.results.map((r: { title: string }) => r.title)).toEqual(["沉穩老派", "第三派"]);
    expect(content.questions.map((q: { options: { result: number }[] }) => q.options.map((o) => o.result))).toEqual([[0, 0], [0, 1]]);
  });

  it("上線過的活動不能換玩法", () => {
    render(<PageEditor initial={{ ...DRAFT, id: "a", status: "live" }} />);
    for (const radio of ["限時領取", "測驗", "抽獎"]) expect(screen.getByRole("radio", { name: new RegExp(radio) })).toHaveProperty("disabled", true);
    expect(screen.getByText(t.editor.kindLocked)).toBeTruthy();
  });

  it("粉絲答完測驗馬上看到結果，改答案後結果跟著變", async () => {
    const quiz = { scores: [[0, 1]], results: [{ title: "探險派", body: "愛新鮮" }, { title: "沉穩派", body: "愛踏實" }] };
    render(<PageChat page={{ ...PAGE, kind: "quiz", questions: PAGE.questions.slice(0, 1), quiz }} />);
    expect(screen.queryByText("探險派")).toBeNull();
    await click("乙");
    expect(screen.getByText("沉穩派")).toBeTruthy();
    await click("改答案");
    await click("甲");
    expect(screen.getByText("探險派")).toBeTruthy();
  });

  it("抽獎的規則與截止時間在參加前就看得到，按鈕是參加抽獎", async () => {
    render(<PageChat page={{ ...PAGE, kind: "draw", questions: [], endsAt: "2026-12-31T15:59:00Z", draw: { rules: "每人一次", winners: 3 } }} />);
    expect(screen.getByText("每人一次")).toBeTruthy();
    expect(screen.getByText("12 月 31 日 23:59（台灣時間）截止")).toBeTruthy();
    expect(button("參加抽獎")).toBeTruthy();
  });

  it("抽獎斷線後重試用同一個編號；其實已經抽成功時，補抽換新的編號", async () => {
    calls.draw.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ ok: false, error: "x" });
    const props = { pageId: "p", winners: 2, endsAt: "2020-01-01T00:00:00Z", ended: true, pool: 5 };
    const { rerender } = render(<DrawPanel {...props} draws={[]} />);
    await click("抽出 2 位得獎者");
    await click("抽出 2 位得獎者");
    const [first, second] = calls.draw.mock.calls.map(([input]) => input);
    expect(second).toEqual(first);
    const record = { id: first.draw, kind: "first", pool: 5, drawn_at: "2026-01-01T00:00:00Z", winner_tag: "得獎：活動", page_draw_winners: [] } as unknown as DrawRecord;
    rerender(<DrawPanel {...props} pool={3} draws={[record]} />);
    await click("補抽 1 位");
    expect(calls.draw.mock.calls.at(-1)![0]).toMatchObject({ after: first.draw });
    expect(calls.draw.mock.calls.at(-1)![0].draw).not.toBe(first.draw);
  });
});

describe("留言活動", () => {
  it("建立完一個再建立下一個，不會改到前一個", async () => {
    calls.saveCampaign.mockResolvedValue({ ok: true, id: "first" });
    const initial: CampaignDraft = {
      id: null, status: "draft", channelId: "c", name: "", postScope: "all", postIds: [], matchMode: "any", keywords: [], excludeKeywords: [],
      minMentions: 0, publicReplyEnabled: true, publicReplies: ["好"], flowId: null, oncePerUser: true, startsAt: null, endsAt: null,
    } as CampaignDraft;
    const view = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <CampaignEditor initial={initial} channels={[]} flows={[]} />
      </Activity>
    );
    const { rerender } = render(view("visible"));
    const save = () => act(async () => void fireEvent.click(screen.getAllByRole("button", { name: /儲存/ })[0]));
    await save();
    await act(async () => rerender(view("hidden")));
    await act(async () => rerender(view("visible")));
    await save();
    expect(calls.saveCampaign.mock.calls.map(([input]) => input.id)).toEqual([null, null]);
  });
});

describe("粉絲的活動頁", () => {
  it("回答後焦點移到下一段，改第一題的答案也一樣；答過的題目不會重新出現一次", async () => {
    render(<PageChat page={PAGE} />);
    await click("甲");
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "第二題" }));
    const second = screen.getByText("第二題");
    await click("丁");
    expect(document.activeElement).toBe(screen.getByRole("form"));
    expect(screen.getByText("第二題")).toBe(second);
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: "改答案" })[0]));
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "第一題" }));
  });

  it("寄送期間不能改信箱、同意與答案；換信箱要重新勾同意", async () => {
    const answer = later<object>();
    calls.submit.mockReturnValue(answer.promise);
    render(<PageChat page={{ ...PAGE, questions: PAGE.questions.slice(0, 1) }} />);
    await click("甲");
    type("Email", "a@example.test");
    fireEvent.click(screen.getByRole("checkbox"));
    await click("寄給我");
    expect(screen.getByLabelText("Email")).toHaveProperty("readOnly", true);
    expect(screen.getByRole("checkbox")).toHaveProperty("disabled", true);
    expect(screen.queryByRole("button", { name: "改答案" })).toBeNull();
    await answer.resolve({ ok: true, email: "a@example.test" });
    await click("換一個信箱");
    expect(screen.getByRole("checkbox")).toHaveProperty("checked", false);
  });
});

describe("領取頁", () => {
  it("確認時帶上目前活動的網址代碼，領到後焦點移到禮物", async () => {
    window.location.hash = "#token";
    calls.confirm.mockResolvedValue({ ok: true, gift: { giftName: "教學", thanks: "拿去用", giftUrl: "", again: false } });
    const { container } = render(<ClaimGift page={{ ...PAGE, giftName: "商家後來換的禮物" }} />);
    // 按下前還不知道是哪一封信，不能先寫出可能不對的禮物名稱。
    expect(container.textContent).not.toContain("商家後來換的禮物");
    await click("確認並領取");
    expect(calls.confirm).toHaveBeenCalledWith("abc123", "token");
    expect(document.activeElement?.textContent).toContain("拿去用");
  });

  it("程式還沒載入時先顯示載入中，不是一片空白", async () => {
    const { renderToString } = await import("react-dom/server");
    const html = renderToString(<ClaimGift page={PAGE} />);
    expect(html).toContain("載入中");
    expect(html).toContain("<noscript>");
  });
});

describe("分頁", () => {
  it("頁碼超過最後一頁時換到最後一頁，範圍內與空的名單不換", () => {
    expect(pageInstead(2, 50, 50)).toBe(1);
    expect(pageInstead(9, 101, 50)).toBe(3);
    expect(pageInstead(3, 101, 50)).toBeNull();
    expect(pageInstead(1, 0, 50)).toBeNull();
  });
});

describe("總覽的粉絲來源", () => {
  it("超過五個活動時，其餘每一個的名稱與人數都看得到", () => {
    const sources = Array.from({ length: 7 }, (_, i) => ({ pageId: `p${i}`, title: `活動${i}`, count: 10 - i }));
    render(<FanHarvest summary={{ total: 49, fresh: 49, sources }} />);
    expect(screen.getByText("其他 2 個活動")).toBeTruthy();
    for (const { title } of sources) expect(screen.getByText(title)).toBeTruthy();
  });
});
