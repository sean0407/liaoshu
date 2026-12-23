// @vitest-environment jsdom
import { act } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiPanels, type AiChannel } from "@/components/ai-panel";
import { DmRuleForm } from "@/components/dm-forms";
import { FlowEditor } from "@/components/flow-editor";
import { t } from "@/i18n/app";
import type { FlowDefinition } from "@/lib/flow/types";

// 私訊規則、AI 設定與流程：在對話裡直接改。伺服器動作是假的。

const calls = vi.hoisted(() => ({ rule: vi.fn(), ai: vi.fn(), ask: vi.fn(), flow: vi.fn() }));
vi.mock("@/app/actions/dm", () => ({ createDmRuleAction: calls.rule }));
vi.mock("@/app/actions/channels", () => ({ saveAiSettingsAction: calls.ai, deleteAnswerAction: vi.fn() }));
vi.mock("@/app/actions/ai", () => ({ tryAiAction: calls.ask }));
vi.mock("@/app/actions/flows", () => ({ saveFlowAction: calls.flow, deleteFlowAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const type = (label: string, value: string) => act(async () => void fireEvent.change(screen.getByLabelText(label), { target: { value } }));
const sent = (fn: { mock: { calls: unknown[][] } }) => Object.fromEntries((fn.mock.calls.at(-1)![1] as FormData).entries());

beforeEach(() => {
  for (const fn of Object.values(calls)) fn.mockReset();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

describe("私訊規則", () => {
  const channels = ["甲", "乙"].map((name) => ({ id: name, name, platform: "instagram", mode: "live" }));
  it("打關鍵字、選流程就能新增，名稱用關鍵字；失敗時留著，成功後清空", async () => {
    calls.rule.mockResolvedValueOnce({ ok: false, error: "無法新增" }).mockResolvedValueOnce({ ok: true, message: "已新增" });
    render(<DmRuleForm channels={channels} flows={[{ id: "f1", name: "領券" }, { id: "f2", name: "運費" }]} />);
    await type("關鍵字", "運費，免運");
    fireEvent.blur(screen.getByLabelText("關鍵字"));
    await click("社群帳號：甲");
    await click(/^乙（/);
    await click("要執行的流程：領券");
    await click("運費");
    await click("新增規則");
    expect(sent(calls.rule)).toEqual({ channelId: "乙", flowId: "f2", matchMode: "contains_any", keywords: "運費\n免運", name: "運費、免運" });
    expect(screen.getByText("無法新增")).toBeTruthy();
    expect(button("移除 運費")).toBeTruthy();
    await click("新增規則");
    expect(screen.queryByRole("button", { name: "移除 運費" })).toBeNull();
  });
});

describe("AI 設定", () => {
  const channel = (id: string): AiChannel => ({ id, name: id, platform: "instagram", mode: "live", ai_enabled: true, ai_auto: false, ai_persona: "親切", ai_knowledge: "10 點開門", ai_handoff_keywords: ["團購"], answers: [] });
  it("問一句看得到回答；改成自己的說法就加進商家資料並存檔", async () => {
    calls.ask.mockResolvedValue({ answer: "會確認後再回覆", verdict: "unsure" });
    calls.ai.mockResolvedValue({ ok: true });
    render(<AiPanels channels={[channel("甲"), channel("乙")]} />);
    const inA = document.querySelector<HTMLElement>("[id='ai-甲-knowledge']")!.closest<HTMLElement>("div[class*=grid]")!;
    const [question] = screen.getAllByLabelText(t.ai.try.label);
    await act(async () => void fireEvent.change(question, { target: { value: "可以停車嗎？" } }));
    await act(async () => void fireEvent.submit(question.closest("form")!));
    expect(calls.ask).toHaveBeenCalledWith({ channelId: "甲", question: "可以停車嗎？", persona: "親切", knowledge: "10 點開門", handoff: ["團購"] });
    expect(inA.textContent).toContain(t.ai.try.unsure);
    await click(t.ai.try.fix);
    await type(t.ai.try.fixLabel, "門口有兩個車位");
    await click(t.ai.try.keep);
    expect(sent(calls.ai)).toEqual({ channelId: "甲", mode: "draft", persona: "親切", knowledge: "10 點開門\n\n問：可以停車嗎？\n答：門口有兩個車位", handoff: "團購" });
    expect(document.querySelector<HTMLTextAreaElement>("[id='ai-甲-knowledge']")!.value).toContain("兩個車位");
    // 換到另一個帳號再回來，內容還在
    await click("社群帳號：甲");
    await click(/^乙（/);
    expect(document.querySelector<HTMLTextAreaElement>("[id='ai-乙-knowledge']")!.closest("[hidden]")).toBeNull();
    expect(document.querySelector<HTMLTextAreaElement>("[id='ai-甲-knowledge']")!.closest("[hidden]")).toBeTruthy();
  });
});

describe("AI 設定：加進商家資料", () => {
  it("只存商家資料，還沒儲存的「自動回」和語氣不會跟著上線", async () => {
    calls.ask.mockResolvedValue({ answer: "會確認後再回覆", verdict: "unsure" });
    calls.ai.mockResolvedValue({ ok: true });
    render(<AiPanels channels={[{ id: "丙", name: "丙", platform: "instagram", mode: "live", ai_enabled: true, ai_auto: false, ai_persona: "親切", ai_knowledge: "10 點開門", ai_handoff_keywords: ["團購"], answers: [] }]} />);
    await act(async () => void fireEvent.click(screen.getByRole("radio", { name: new RegExp(t.ai.modes.auto[0]) })));
    await type(t.ai.persona, "很兇");
    const question = screen.getByLabelText(t.ai.try.label);
    await act(async () => void fireEvent.change(question, { target: { value: "可以停車嗎？" } }));
    await act(async () => void fireEvent.submit(question.closest("form")!));
    await click(t.ai.try.fix);
    await type(t.ai.try.fixLabel, "可以");
    await click(t.ai.try.keep);
    expect(sent(calls.ai)).toMatchObject({ mode: "draft", persona: "親切", knowledge: "10 點開門\n\n問：可以停車嗎？\n答：可以" });
    expect(screen.getByRole<HTMLInputElement>("radio", { name: new RegExp(t.ai.modes.auto[0]) }).checked).toBe(true);
    expect(screen.getByText(t.ai.unsaved)).toBeTruthy();
  });

  it("沒有用 AI 或全部暫停時，不會說已經通知真人", async () => {
    calls.ask.mockResolvedValue({ answer: "", verdict: "human" });
    render(<AiPanels paused channels={[{ id: "丁", name: "丁", platform: "instagram", mode: "live", ai_enabled: true, ai_auto: true, ai_persona: "", ai_knowledge: "", ai_handoff_keywords: [], answers: [] }]} />);
    const question = screen.getByLabelText(t.ai.try.label);
    await act(async () => void fireEvent.change(question, { target: { value: "找真人" } }));
    await act(async () => void fireEvent.submit(question.closest("form")!));
    expect(screen.getByText(t.ai.try.noAi)).toBeTruthy();
    expect(screen.queryByText(t.ai.try.human)).toBeNull();
  });
});

describe("流程編輯", () => {
  const flow: FlowDefinition = {
    start: "a",
    nodes: [
      { id: "a", type: "message", text: "嗨", buttons: [{ type: "postback", title: "要", next: "b" }], quickReplies: [{ title: "不要", next: "c" }], next: null },
      { id: "b", type: "message", text: "給你連結", buttons: [], quickReplies: [], next: null },
      { id: "c", type: "message", text: "下次見", buttons: [], quickReplies: [], next: null },
    ],
  };
  const texts = () => screen.getAllByLabelText("訊息內容").map((el) => (el as HTMLTextAreaElement).value);
  const open = () => render(<FlowEditor flowId="f" initialName="領券" initialDefinition={flow} usedBy={{ campaigns: 1, dmRules: 0 }} />);

  it("點哪個選項，下面就接到哪條路；插進一步會接在中間，刪掉會接回去", async () => {
    calls.flow.mockResolvedValue({ ok: true });
    open();
    expect(texts()).toEqual(["嗨", "給你連結"]);
    await click("走這裡：不要");
    expect(texts()).toEqual(["嗨", "下次見"]);
    await click("第 1 步之後：＋");
    await click("＋ 貼標籤");
    expect(screen.getAllByRole("group", { name: /步：/ }).map((el) => el.getAttribute("aria-label"))).toEqual(["第 1 步：傳一則訊息", "第 2 步：貼標籤", "第 4 步：傳一則訊息"]);
    await type("貼上標籤", "沒興趣");
    fireEvent.blur(screen.getByLabelText("貼上標籤"));
    await click("儲存流程");
    const { nodes } = calls.flow.mock.calls[0][2] as FlowDefinition;
    expect(nodes[1]).toMatchObject({ type: "tag", add: ["沒興趣"], next: "c" });
    expect(nodes[0]).toMatchObject({ quickReplies: [{ next: nodes[1].id }] });
    await click("刪除第 2 步");
    expect(texts()).toEqual(["嗨", "下次見"]);
  });

  const frame = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 40))));

  it("新增一步後焦點在輸入框，不在刪除鈕；刪掉的可以復原，按鈕和文字都回來", async () => {
    open();
    await click("第 2 步之後：＋ 接下來");
    await click("＋ 傳一則訊息");
    await frame();
    expect(document.activeElement).toBe(screen.getAllByLabelText("訊息內容")[2]);
    await click("刪除第 3 步");
    // 這一步沒有下一步，指向它的按鈕會一起移除
    await click("刪除第 2 步");
    await frame();
    expect(screen.queryByLabelText("按鈕 1的文字")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("1 個選項也一起移除了");
    expect(document.activeElement).toBe(button("復原"));
    await click("復原");
    expect(screen.getByLabelText<HTMLInputElement>("按鈕 1的文字").value).toBe("要");
    expect(texts()).toEqual(["嗨", "給你連結"]);
    expect(screen.queryByRole("button", { name: "復原" })).toBeNull();
  });

  it("沒接到的步驟也看得到、改得了；選項可以回到同一步", async () => {
    calls.flow.mockResolvedValue({ ok: true });
    open();
    await click("移除快速回覆 1");
    const lost = screen.getByRole("list", { name: "沒接到的步驟" });
    expect(lost.querySelector("textarea")!.value).toBe("下次見");
    await act(async () => void fireEvent.change(lost.querySelector("textarea")!, { target: { value: "改好了" } }));
    await click(/^按鈕 1 點了之後/);
    await click("回到這一步");
    await click("儲存流程");
    const { nodes } = calls.flow.mock.calls.at(-1)![2] as FlowDefinition;
    expect(nodes[0]).toMatchObject({ buttons: [{ next: "a" }] });
    expect(nodes[2]).toMatchObject({ text: "改好了" });
  });

  it("沒填的那一步在別條路上，儲存時會走過去並說是第幾步", async () => {
    open();
    await click("走這裡：不要");
    await act(async () => void fireEvent.change(screen.getAllByLabelText("訊息內容")[1], { target: { value: "" } }));
    await click("走這裡：要");
    expect(texts()).toEqual(["嗨", "給你連結"]);
    await click("儲存流程");
    expect(calls.flow).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(/^第 3 步：/);
    expect(texts()).toEqual(["嗨", ""]);
  });
});
