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
import { PageStart } from "@/components/pages/page-start";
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
  line: vi.fn(),
  confirm: vi.fn(),
  draw: vi.fn(),
  saveCampaign: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
  make: vi.fn(),
  template: vi.fn(),
  rewrite: vi.fn(),
}));
vi.mock("@/app/actions/pages", () => ({ savePageAction: calls.save, setPageStatusAction: calls.status, deletePageAction: vi.fn(), drawWinnersAction: calls.draw }));
vi.mock("@/app/actions/public-page", () => ({ submitEntryAction: calls.submit, startLineEntryAction: calls.line, confirmEntryAction: calls.confirm }));
vi.mock("@/lib/proof-client", () => ({ prepareProof: () => {}, takeProof: () => ({ then: (go: (proof: string) => unknown) => go("proof") }) }));
vi.mock("@/app/actions/campaigns", () => ({ saveCampaignAction: calls.saveCampaign, setCampaignStatusAction: vi.fn(async () => ({ ok: true })), deleteCampaignAction: vi.fn(), listPostsAction: vi.fn(async () => []) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: calls.replace, refresh: vi.fn(), push: calls.push }) }));
vi.mock("@/app/actions/page-ai", () => ({ makePageAction: calls.make, fromTemplateAction: calls.template, rewriteTextAction: calls.rewrite }));

const DRAFT: PageDraft = {
  id: "a",
  status: "draft",
  title: "範例活動",
  locale: "zh-TW",
  tags: "",
  endsAt: "",
  url: "https://liaoshu.test/p/abc",
  lineChannelId: "",
  searchListed: false,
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
  line: false,
};

const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => act(async () => void fireEvent.click(button(name)));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const write = async (label: string, value: string) => {
  fireEvent.change(document.querySelector("dialog[open] .field")!, { target: { value } });
  expect(document.querySelector("dialog[open] label")!.textContent).toBe(label);
  await click("換上");
};
/** 在手機畫面上點一句、改成新的字 */
const rewrite = async (label: string, before: string, value: string) => {
  await click(before ? t.editor.editText(label, before) : t.editor.empty(label));
  await write(label, value);
};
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
  // jsdom 還沒有做對話框的開關
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(cleanup);

describe("編輯活動", () => {
  it("還沒存的內容，切走再回來仍然保留", async () => {
    const view = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <PageEditor initial={DRAFT} />
      </Activity>
    );
    const { rerender } = render(view("visible"));
    await rewrite("活動名稱", "範例活動", "寫到一半");
    await act(async () => rerender(view("hidden")));
    await act(async () => rerender(view("visible")));
    expect(button(t.editor.editText("活動名稱", "寫到一半"))).toBeTruthy();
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
    await rewrite("活動名稱", "活動 B", "活動 B2");
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: "儲存" }).at(-1)!));
    expect(calls.save).toHaveBeenCalledTimes(1);
    expect(calls.save.mock.calls[0][0]).toMatchObject({ id: "b", title: "活動 B2" });
  });

  it("儲存還沒完成時繼續打字，新的字會留著並顯示還沒儲存", async () => {
    const answer = later<object>();
    calls.save.mockReturnValue(answer.promise);
    render(<PageEditor initial={{ ...DRAFT, id: "a", status: "live" }} />);
    await rewrite("活動名稱", "範例活動", "新名稱");
    await click("儲存");
    await click(t.editor.stepGift);
    await rewrite("禮物名稱", "教學", "後來改的禮物");
    await answer.resolve({ ok: true, message: "已儲存，活動頁已經更新。", id: "a" });
    expect(button(t.editor.editText("禮物名稱", "後來改的禮物"))).toBeTruthy();
    expect(screen.getByText("有還沒儲存的修改")).toBeTruthy();
    expect(screen.queryByText(/已儲存/)).toBeNull();
  });

  it("暫停中改了內容，重新上線前會先存好；沒改就只換狀態", async () => {
    calls.save.mockResolvedValue({ ok: true, message: "已儲存。", id: "a" });
    calls.status.mockResolvedValue({ ok: true, message: "上線了！" });
    const { unmount } = render(<PageEditor initial={{ ...DRAFT, id: "a", status: "paused" }} />);
    await click(t.editor.stepGift);
    await rewrite("禮物名稱", "教學", "新禮物");
    await click("儲存並重新上線");
    expect(calls.save.mock.calls[0][0].content.giftName).toBe("新禮物");
    expect(calls.status).toHaveBeenCalledWith("a", "live");
    unmount();
    calls.save.mockClear();
    render(<PageEditor initial={{ ...DRAFT, id: "a", status: "paused" }} />);
    await click("重新上線");
    expect(calls.save).not.toHaveBeenCalled();
  });

  it("試玩選了某個選項後把它刪掉，預覽會重來，不會留下空白的回答", async () => {
    const { container } = render(<PageEditor initial={DRAFT} />);
    await click("試玩");
    const phone = within(container.querySelector<HTMLElement>(".phone")!);
    await act(async () => void fireEvent.click(phone.getByRole("button", { name: "混合" })));
    await click("問題 1");
    await click("移除選項 3");
    expect(screen.queryByRole("button", { name: t.editor.editText("選項 3", "混合") })).toBeNull();
    await click("試玩");
    expect(phone.getByRole("button", { name: "油" })).toBeTruthy();
    expect(container.querySelector(".phone .fan-bubble-me")).toBeNull();
  });

  it("剛做好的活動先看到怎麼改，網址上的記號會拿掉", () => {
    const replaceState = vi.spyOn(window.history, "replaceState");
    render(<PageEditor initial={DRAFT} fresh />);
    expect(screen.getByText(t.editor.made)).toBeTruthy();
    expect(replaceState).toHaveBeenCalled();
    replaceState.mockRestore();
  });

  it("點一句改一句：只有那一句變，取消不會改到", async () => {
    calls.save.mockResolvedValue({ ok: true });
    render(<PageEditor initial={DRAFT} />);
    await click(t.editor.editText("開場白", "嗨"));
    fireEvent.change(screen.getByLabelText("開場白", { selector: "dialog *" }), { target: { value: "不要這個" } });
    await click("取消");
    expect(button(t.editor.editText("開場白", "嗨"))).toBeTruthy();
    await click(t.editor.editText("開場白", "嗨"));
    fireEvent.change(screen.getByLabelText("開場白", { selector: "dialog *" }), { target: { value: "哈囉！" } });
    await click("換上");
    await click("儲存");
    expect(calls.save.mock.calls[0][0]).toMatchObject({ title: DRAFT.title, content: { ...DRAFT.content, intro: "哈囉！" } });
  });

  it("請 AI 改：送出的是眼前這一版，不滿意可以還原；失敗時原本的字還在", async () => {
    calls.rewrite.mockResolvedValueOnce({ text: "AI 寫的" }).mockResolvedValueOnce({ error: t.editor.askErrors.budget });
    render(<PageEditor initial={DRAFT} />);
    await click(t.editor.editText("開場白", "嗨"));
    const box = () => screen.getByLabelText("開場白", { selector: "dialog *" });
    fireEvent.change(box(), { target: { value: "我先改的" } });
    await click("改改看");
    expect(calls.rewrite).not.toHaveBeenCalled();
    type("請 AI 幫你改", "活潑一點");
    // 選字時按的 Enter（Safari 只看得出 keyCode 229）不能送出
    for (const extra of [{ isComposing: true }, { keyCode: 229 }]) fireEvent.keyDown(screen.getByLabelText("請 AI 幫你改"), { key: "Enter", ...extra });
    expect(calls.rewrite).not.toHaveBeenCalled();
    await click("改改看");
    expect(calls.rewrite.mock.calls[0][0]).toMatchObject({ key: "intro", ask: "活潑一點", page: { content: { intro: "我先改的" } } });
    expect(box()).toHaveProperty("value", "AI 寫的");
    await click("還原");
    expect(box()).toHaveProperty("value", "我先改的");
    type("請 AI 幫你改", "再一次");
    await click("改改看");
    expect(screen.getByText(t.editor.askErrors.budget)).toBeTruthy();
    expect(box()).toHaveProperty("value", "我先改的");
  });

  it("話裡提到按鈕卻沒放連結時提醒，不擋上線；放了就不提", async () => {
    render(<PageEditor initial={{ ...DRAFT, content: { ...DRAFT.content, thanks: "點下面的按鈕打開" } }} />);
    await click(t.editor.missingLink);
    fireEvent.change(document.querySelector("dialog input")!, { target: { value: "https://example.com/a" } });
    await click("換上");
    expect(screen.queryByText(t.editor.missingLink)).toBeNull();
  });

  it("還有沒填的地方時列出來，點了就能改，填好前不能上線", async () => {
    calls.save.mockResolvedValue({ ok: true });
    calls.status.mockResolvedValue({ ok: true, message: "上線了！" });
    render(<PageEditor initial={{ ...DRAFT, content: { ...DRAFT.content, thanks: "輸入【填：折扣碼】" } }} />);
    await click("上線");
    expect(calls.status).not.toHaveBeenCalled();
    const [blank] = screen.getAllByRole("button", { name: /折扣碼（在/ });
    await act(async () => void fireEvent.click(blank));
    fireEvent.change(document.querySelector("dialog textarea")!, { target: { value: "輸入 HI100" } });
    await click("換上");
    await click("儲存並上線");
    expect(calls.save.mock.calls[0][0].content.thanks).toBe("輸入 HI100");
    expect(calls.status).toHaveBeenCalledWith("a", "live");
  });
});

describe("做一個活動", () => {
  const start = (ai = { ready: true, left: 3, limit: 10 }) => <PageStart organizer="小安" ai={ai} limits={{ wish: 500, topic: 12, gift: 24 }} />;

  it("一句話做好後帶到編輯頁；再回來是空白的，不會做出兩份", async () => {
    calls.make.mockResolvedValue({ id: "p1" });
    const view = (mode: "visible" | "hidden") => <Activity mode={mode}>{start()}</Activity>;
    const { rerender } = render(view("visible"));
    type(t.start.wish, "送新粉絲折扣券");
    await click(t.start.make);
    expect(calls.make).toHaveBeenCalledExactlyOnceWith("送新粉絲折扣券");
    expect(calls.push).toHaveBeenCalledWith("/app/pages/p1?done=made");
    await act(async () => rerender(view("hidden")));
    await act(async () => rerender(view("visible")));
    expect(screen.getByLabelText(t.start.wish)).toHaveProperty("value", "");
  });

  it("AI 做不出來時，寫好的那句話還在，上面那句話捲到眼前並且可以用", async () => {
    calls.make.mockResolvedValue({ error: t.start.errors.budget, fallback: true });
    calls.template.mockResolvedValue({ id: "p2" });
    render(start());
    type(t.start.wish, "送新粉絲折扣券");
    await click(t.start.make);
    expect(screen.getByRole("alert").textContent).toBe(t.start.errors.budget);
    expect(screen.getByLabelText(t.start.wish)).toHaveProperty("value", "送新粉絲折扣券");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    await click("想辦什麼：一個測驗");
    await click("一場抽獎");
    expect(screen.getByRole("button", { name: "送什麼：三包濾掛" })).toBeTruthy();
    await click("送什麼：三包濾掛");
    type("自己寫一個", "豆子");
    await click("換上");
    await click(t.start.useTemplate);
    expect(calls.template).toHaveBeenCalledWith({ who: "coffee", kind: "draw", topic: "", giftUrl: "", gift: "豆子" });
    expect(calls.push).toHaveBeenCalledWith("/app/pages/p2?done=made");
  });

  it("自己寫身分和禮物：換玩法時自己寫的禮物留著，手機裡的活動跟著變", async () => {
    calls.template.mockResolvedValue({ id: "p3" });
    const { container } = render(start());
    await click("你是做什麼的：賣咖啡的");
    type(t.start.whoOwn, "皮件");
    await click("換上");
    expect(screen.getByRole("button", { name: "你是做什麼的：做皮件的" })).toBeTruthy();
    await click(`送什麼：${t.start.gifts.quiz[0]}`);
    type("自己寫一個", "鑰匙圈");
    await click("換上");
    await click("想辦什麼：一個測驗");
    await click("一份小禮物");
    expect(container.querySelector(".phone")!.textContent).toContain("送你「鑰匙圈」");
    await click(t.start.useTemplate);
    expect(calls.template).toHaveBeenCalledWith({ who: null, kind: "claim", topic: "皮件", giftUrl: "", gift: "鑰匙圈" });
  });

  it("AI 沒開通時不提 AI；次數用完時說明何時恢復，那句話照樣能用", () => {
    const { rerender } = render(start({ ready: false, left: 0, limit: 10 }));
    expect(screen.queryByLabelText(t.start.wish)).toBeNull();
    rerender(start({ ready: true, left: 0, limit: 10 }));
    expect(screen.getByText(t.start.errors.quota(10))).toBeTruthy();
    expect(button(t.start.useTemplate)).toBeTruthy();
  });
});

describe("三種玩法", () => {
  it("換成測驗後可以指定選項偏向哪種結果；移除結果時選項跟著調整", async () => {
    calls.save.mockResolvedValue({ ok: true, id: "q" });
    render(<PageEditor initial={{ ...DRAFT, ...sample("quiz", "小安") }} />);
    await click("問題 1");
    await click("選項 1 偏向的結果：清爽探險派");
    await click("沉穩老派");
    await click("測驗結果");
    await click("＋ 加一種結果");
    await rewrite("結果 3 的名稱", "", "第三派");
    await rewrite("結果 3 的說明", "", "說明");
    await click("問題 2");
    await click("選項 2 偏向的結果：沉穩老派");
    await click("第三派");
    await click("測驗結果");
    await click("移除結果 1");
    await click("儲存");
    const { content } = calls.save.mock.calls[0][0];
    expect(content.results.map((r: { title: string }) => r.title)).toEqual(["沉穩老派", "第三派"]);
    expect(content.questions.map((q: { options: { result: number }[] }) => q.options.map((o) => o.result))).toEqual([[0, 0], [0, 1]]);
  });

  it("試玩時把信箱送出去，不會變成儲存活動", async () => {
    calls.save.mockResolvedValue({ ok: true, id: "a" });
    render(<PageEditor initial={{ ...DRAFT, status: "live" }} />);
    await rewrite("開場白", "嗨", "改到一半");
    await click("試玩");
    await click("油");
    type("Email", "a@example.test");
    fireEvent.click(document.querySelector(".phone input[type=checkbox]")!);
    await act(async () => void fireEvent.submit(screen.getByLabelText("Email").closest("form")!));
    expect(calls.save).not.toHaveBeenCalled();
    expect(document.querySelector("form form")).toBeNull();
    await click(t.editor.keepEditing);
    expect(button(t.editor.editText("開場白", "改到一半"))).toBeTruthy();
  });

  it("有一格沒填就存檔：直接跳到那一段，那一格看得出是空的", async () => {
    calls.save.mockResolvedValue({ ok: false, error: "請填選項文字" });
    render(<PageEditor initial={DRAFT} />);
    await click("問題 1");
    await click("＋ 加一個選項");
    await click("開場");
    await click("儲存");
    expect(button("問題 1").getAttribute("aria-pressed")).toBe("true");
    expect(button(t.editor.empty("選項 4"))).toBeTruthy();
  });

  it("選項旁邊點了就能換標籤：用過的直接選，也能自己寫或不貼", async () => {
    calls.save.mockResolvedValue({ ok: true, id: "a" });
    render(<PageEditor initial={DRAFT} />);
    await click("問題 1");
    await click("選項 1 的標籤：油");
    await click("乾");
    await click("選項 2 的標籤：乾");
    type(t.editor.newTag, "敏感肌");
    await click("換上");
    await click("選項 3 的標籤：混合");
    await click(t.editor.clearTag);
    await click("加一個問題");
    expect(button("問題 2").getAttribute("aria-pressed")).toBe("true");
    await click("移除這個問題");
    await click("儲存");
    expect(calls.save.mock.calls[0][0].content.questions.map((q: { options: { tag: string }[] }) => q.options.map((o) => o.tag))).toEqual([["乾", "敏感肌", ""]]);
  });

  it("上線過的活動不能換玩法", () => {
    render(<PageEditor initial={{ ...DRAFT, id: "a", status: "live" }} />);
    for (const kind of ["限時領取", "測驗", "抽獎"]) expect(screen.queryByRole("button", { name: kind })).toBeNull();
  });

  it("開獎前可以改名額與截止時間，開獎後不再顯示，儲存時照原樣送出", async () => {
    const initial = { ...DRAFT, id: "a", status: "live" as const, endsAt: "2026-12-31T23:59", content: { ...DRAFT.content, kind: "draw" as const, winners: 3, rules: "規則" } };
    const { rerender } = render(<PageEditor initial={initial} />);
    expect(screen.getByLabelText(t.editor.winners)).toBeTruthy();
    expect(screen.getByLabelText(t.editor.drawEndsAt)).toBeTruthy();
    rerender(<PageEditor initial={initial} drawn />);
    await click(t.editor.openContent);
    expect(screen.queryByLabelText(t.editor.winners)).toBeNull();
    expect(screen.queryByLabelText(t.editor.drawEndsAt)).toBeNull();
    calls.save.mockResolvedValue({ ok: true, id: "a" });
    await click(t.editor.themes.sea);
    await click("儲存");
    expect(calls.save.mock.calls[0][0]).toMatchObject({ endsAt: "2026-12-31T23:59:00+08:00", content: { winners: 3, theme: "sea" } });
  });

  it("得獎者先列 5 位，其他的摺起來，名次接著數", () => {
    const winners = Array.from({ length: 7 }, (_, i) => ({ id: `w${i}`, position: i + 1, person: { name: `得獎${i + 1}`, email: "", lineContact: null, reachable: true } }));
    render(<DrawPanel pageId="p" proofUrl="/p/x/draw" winners={7} endsAt={null} ended pool={0} draws={[{ id: "d", kind: "first", drawn_at: "2026-12-23T00:00:00Z", pool: 9, winner_tag: "得獎", winners }]} />);
    const rest = screen.getByText("還有 2 位得獎者").closest("details")!;
    expect(rest.open).toBe(false);
    expect(rest.querySelector("ol")!.start).toBe(6);
    expect(rest.textContent).toContain("得獎6得獎7");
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
    const props = { pageId: "p", proofUrl: "/p/x/draw", winners: 2, endsAt: "2020-01-01T00:00:00Z", ended: true, pool: 5 };
    const { rerender } = render(<DrawPanel {...props} draws={[]} />);
    await click("抽出 2 位得獎者");
    await click("抽出 2 位得獎者");
    const [first, second] = calls.draw.mock.calls.map(([input]) => input);
    expect(second).toEqual(first);
    const record = { id: first.draw, kind: "first", pool: 5, drawn_at: "2026-01-01T00:00:00Z", winner_tag: "得獎：活動", winners: [] } as unknown as DrawRecord;
    rerender(<DrawPanel {...props} pool={3} draws={[record]} />);
    await click("補抽 1 位");
    expect(calls.draw.mock.calls.at(-1)![0]).toMatchObject({ after: first.draw });
    expect(calls.draw.mock.calls.at(-1)![0].draw).not.toBe(first.draw);
  });
});

describe("留言回覆", () => {
  it("建立完一個再建立下一個，不會改到前一個", async () => {
    calls.saveCampaign.mockResolvedValue({ ok: true, id: "first" });
    const initial: CampaignDraft = {
      id: null, status: "draft", channelId: "c", name: "", postScope: "all", postIds: [], matchMode: "any", keywords: [], excludeKeywords: [],
      minMentions: 0, publicReplyEnabled: true, publicReplies: ["好"], flowId: null, pageId: null, dmText: "", oncePerUser: true, startsAt: null, endsAt: null,
    };
    const view = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <CampaignEditor initial={initial} channels={[]} pages={[]} flows={[]} />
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

describe("換社群帳號", () => {
  it("已選的貼文會清掉，不會拿 A 帳號的貼文去比對 B 帳號的留言", async () => {
    calls.saveCampaign.mockResolvedValue({ ok: true, id: "x" });
    const channel = (id: string) => ({ id, name: id, platform: "instagram", mode: "live", status: "connected" });
    const initial: CampaignDraft = {
      id: "x", status: "draft", channelId: "a", name: "n", postScope: "specific", postIds: ["1"], matchMode: "any", keywords: [], excludeKeywords: [],
      minMentions: 0, publicReplyEnabled: true, publicReplies: ["好"], flowId: null, pageId: null, dmText: "", oncePerUser: true, startsAt: null, endsAt: null,
    };
    render(<CampaignEditor initial={initial} channels={[channel("a"), channel("b")]} pages={[]} flows={[]} />);
    await click("社群帳號：a");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /^b（/ })));
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: /儲存/ })[0]));
    expect(calls.saveCampaign.mock.calls.at(-1)![0]).toMatchObject({ channelId: "b", postIds: [] });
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
    const sources = Array.from({ length: 7 }, (_, i) => ({ source: null, pageId: `p${i}`, title: `活動${i}`, count: 10 - i }));
    render(<FanHarvest summary={{ total: 49, fresh: 49, sources }} fans={[]} />);
    expect(screen.getByText("其他 2 個來源，9 位")).toBeTruthy();
    for (const { title } of sources) expect(screen.getByText(title)).toBeTruthy();
  });

  it("新粉絲比果子多時，說明只列最新的幾位", () => {
    render(<FanHarvest summary={{ total: 60, fresh: 60, sources: [] }} fans={[{ id: "a", name: "阿芬", tags: [], pageId: null, source: "line", title: null, contactId: null }]} />);
    expect(screen.getByText("果子是最新的 1 位")).toBeTruthy();
  });

  it("點一顆果子看得到是誰、從哪個活動來；方向鍵可以換一顆", () => {
    const fan = (id: string, name: string, contactId: string | null) => ({ id, name, tags: ["乾肌"], pageId: "p0", source: null, title: "秋冬抽獎", contactId });
    render(<FanHarvest summary={{ total: 2, fresh: 2, sources: [{ pageId: "p0", source: null, title: "秋冬抽獎", count: 2 }] }} fans={[fan("a", "阿芬", "c1"), fan("b", "小美", null)]} />);
    // 最新的那位一開始就打開
    expect(screen.getByText("阿芬")).toBeTruthy();
    expect(screen.queryByText(/果子是最新的/)).toBeNull();
    expect(screen.getByText("乾肌")).toBeTruthy();
    expect(screen.getByRole("link", { name: "打開對話" }).getAttribute("href")).toBe("/app/inbox?c=c1");
    fireEvent.keyDown(screen.getByRole("button", { name: "阿芬，秋冬抽獎" }), { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "小美，秋冬抽獎" }));
    expect(screen.getByText("小美")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "打開對話" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "阿芬，秋冬抽獎" }));
    expect(screen.getByText("阿芬")).toBeTruthy();
  });
});
