import { describe, expect, it } from "vitest";
import { fillVariables, normalizeEmail, normalizePhone, resumeAtNode, resumeWithText, startFlow, type ContactView } from "@/lib/flow/runner";
import { decodePayload, encodePayload, flowDefinitionSchema, flowWarnings, type FlowDefinition } from "@/lib/flow/types";
import { FLOW_TEMPLATES } from "@/lib/flow/templates";

const FLOW_ID = "11111111-2222-4333-8444-555555555555";
const contact: ContactView = {
  tags: [],
  email: null,
  phone: null,
  fields: {},
  is_follower: null,
  username: "amy",
  display_name: null,
};

const followGate: FlowDefinition = flowDefinitionSchema.parse({
  start: "hello",
  nodes: [
    {
      id: "hello",
      type: "message",
      text: "嗨 {{name}}！追蹤我們後點下面按鈕領取",
      buttons: [{ type: "postback", title: "我已追蹤", next: "check" }],
    },
    { id: "check", type: "condition", check: { kind: "is_follower" }, yes: "tag", no: "retry" },
    { id: "tag", type: "tag", add: ["已領取"], next: "link" },
    { id: "link", type: "message", text: "這是你的連結", buttons: [{ type: "url", title: "打開", url: "https://example.com/a" }] },
    {
      id: "retry",
      type: "message",
      text: "還沒看到你的追蹤喔",
      quickReplies: [{ title: "再試一次", next: "check" }],
    },
  ],
});

describe("流程定義驗證", () => {
  it("擋下指向不存在步驟、重複代號與不是 http 的網址", () => {
    expect(flowDefinitionSchema.safeParse({ start: "a", nodes: [{ id: "a", type: "message", text: "hi", next: "zzz" }] }).success).toBe(false);
    expect(
      flowDefinitionSchema.safeParse({
        start: "a",
        nodes: [
          { id: "a", type: "message", text: "hi" },
          { id: "a", type: "message", text: "hi" },
        ],
      }).success,
    ).toBe(false);
    expect(
      flowDefinitionSchema.safeParse({
        start: "a",
        nodes: [{ id: "a", type: "message", text: "hi", buttons: [{ type: "url", title: "x", url: "javascript:alert(1)" }] }],
      }).success,
    ).toBe(false);
  });

  it("內建範本全部通過驗證", () => {
    for (const template of FLOW_TEMPLATES) {
      const parsed = flowDefinitionSchema.safeParse(template.definition);
      expect(parsed.success, template.id).toBe(true);
    }
  });

  it("第一則訊息沒有選項時提醒", () => {
    const def = flowDefinitionSchema.parse({
      start: "a",
      nodes: [
        { id: "a", type: "message", text: "1", next: "b" },
        { id: "b", type: "message", text: "2" },
      ],
    });
    expect(flowWarnings(def).length).toBe(1);
    expect(flowWarnings(followGate)).toEqual([]);
  });

  it("按鈕資料可以編碼再解回來，格式不對就拒絕", () => {
    expect(decodePayload(encodePayload(FLOW_ID, "check"))).toEqual({ flowId: FLOW_ID, nodeId: "check" });
    expect(decodePayload("f:not-a-uuid:check")).toBeNull();
    expect(decodePayload("GET_STARTED")).toBeNull();
    expect(decodePayload(null)).toBeNull();
  });
});

describe("流程執行", () => {
  it("起始訊息帶入名稱並停下來等顧客點選", () => {
    const result = startFlow(FLOW_ID, followGate, contact, { singleMessage: true });
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0].text).toBe("嗨 amy！追蹤我們後點下面按鈕領取");
    expect(result.messages[0].buttons[0]).toEqual({ type: "postback", title: "我已追蹤", payload: encodePayload(FLOW_ID, "check") });
    expect(result.state).toMatchObject({ node_id: "hello", awaiting: "choice" });
  });

  it("未追蹤走重試分支，追蹤後貼標籤並送出連結", () => {
    const notYet = resumeAtNode(FLOW_ID, followGate, "check", { ...contact, is_follower: false });
    expect(notYet.messages[0].text).toBe("還沒看到你的追蹤喔");
    expect(notYet.state).toMatchObject({ node_id: "retry", awaiting: "choice" });

    const done = resumeAtNode(FLOW_ID, followGate, "check", { ...contact, is_follower: true });
    expect(done.patch.tags).toEqual(["已領取"]);
    expect(done.messages[0].buttons[0]).toMatchObject({ type: "url", url: "https://example.com/a" });
    expect(done.state).toBeNull();
  });

  it("追蹤狀態未知時當成未追蹤", () => {
    expect(resumeAtNode(FLOW_ID, followGate, "check", contact).messages[0].text).toBe("還沒看到你的追蹤喔");
  });

  it("顧客直接打出選項文字也能接續；打別的則交給其他規則", () => {
    const start = startFlow(FLOW_ID, followGate, contact);
    const typed = resumeWithText(followGate, start.state!, " 我已追蹤 ", { ...contact, is_follower: true });
    expect(typed.unmatched).toBe(false);
    expect(typed.messages[0].text).toBe("這是你的連結");

    const other = resumeWithText(followGate, start.state!, "請問營業時間", contact);
    expect(other.unmatched).toBe(true);
    expect(other.state).toEqual(start.state);
    expect(other.messages).toHaveLength(0);
  });

  it("留言觸發時只送第一則，顧客回任何話後才繼續", () => {
    const def = flowDefinitionSchema.parse({
      start: "a",
      nodes: [
        { id: "a", type: "message", text: "第一則", next: "b" },
        { id: "b", type: "message", text: "第二則", next: "c" },
        { id: "c", type: "message", text: "第三則" },
      ],
    });
    const first = startFlow(FLOW_ID, def, contact, { singleMessage: true });
    expect(first.messages.map((m) => m.text)).toEqual(["第一則"]);
    expect(first.state).toMatchObject({ node_id: "b", awaiting: "any" });

    const rest = resumeWithText(def, first.state!, "好", contact);
    expect(rest.messages.map((m) => m.text)).toEqual(["第二則", "第三則"]);
    expect(rest.state).toBeNull();

    // 不是留言觸發（例如私訊關鍵字）就一次送完
    expect(startFlow(FLOW_ID, def, contact).messages).toHaveLength(3);
  });

  it("收集 Email：格式錯誤會重問，三次後放棄並交給其他規則", () => {
    const def = flowDefinitionSchema.parse({
      start: "ask",
      nodes: [
        { id: "ask", type: "collect", field: "email", prompt: "請留下 Email", retry: "格式不太對，請再輸入一次", next: "thanks" },
        { id: "thanks", type: "message", text: "收到，謝謝！" },
      ],
    });
    const asked = startFlow(FLOW_ID, def, contact, { singleMessage: true });
    expect(asked.state).toMatchObject({ node_id: "ask", awaiting: "input", attempts: 0 });

    const bad1 = resumeWithText(def, asked.state!, "不知道", contact);
    expect(bad1.messages[0].text).toBe("格式不太對，請再輸入一次");
    expect(bad1.state?.attempts).toBe(1);
    const bad2 = resumeWithText(def, bad1.state!, "abc@", contact);
    expect(bad2.state?.attempts).toBe(2);
    const bad3 = resumeWithText(def, bad2.state!, "還是不知道", contact);
    expect(bad3.unmatched).toBe(true);
    expect(bad3.state).toBeNull();

    const ok = resumeWithText(def, bad1.state!, " Amy@Example.COM ", contact);
    expect(ok.patch.email).toBe("amy@example.com");
    expect(ok.messages[0].text).toBe("收到，謝謝！");
    expect(ok.state).toBeNull();
  });

  it("不等顧客回應就繞回前面的流程不能存檔；中間有按鈕或收集資料就可以", () => {
    const loop = flowDefinitionSchema.safeParse({
      start: "a",
      nodes: [
        { id: "a", type: "message", text: "第一則", next: "b" },
        { id: "b", type: "tag", add: ["x"], next: "a" },
      ],
    });
    expect(loop.success).toBe(false);
    expect(loop.error!.issues[0]).toMatchObject({ path: ["nodes", 0] });
    expect(loop.error!.issues[0].message).toContain("不停重複");

    const viaCondition = flowDefinitionSchema.safeParse({
      start: "c",
      nodes: [
        { id: "c", type: "condition", check: { kind: "has_tag", tag: "x" }, yes: "d", no: "c" },
        { id: "d", type: "message", text: "好" },
      ],
    });
    expect(viaCondition.success).toBe(false);

    // 有按鈕的訊息會停下來等顧客點，所以繞回來是允許的（例如「再看一次」）。
    const withChoice = flowDefinitionSchema.safeParse({
      start: "menu",
      nodes: [
        { id: "menu", type: "message", text: "選一個", quickReplies: [{ title: "再看一次", next: "info" }] },
        { id: "info", type: "message", text: "說明", next: "menu" },
      ],
    });
    expect(withChoice.success).toBe(true);
  });

  it("沒被存檔檢查擋到的循環（舊資料）會停止執行，不會重複送出訊息", () => {
    const def = {
      start: "a",
      nodes: [
        { id: "a", type: "message", text: "重複", buttons: [], quickReplies: [], next: "a" },
      ],
    } as unknown as FlowDefinition;
    expect(() => startFlow(FLOW_ID, def, contact)).toThrow("不停重複");
  });

  it("很長的流程（超過 15 步）會完整送出，不會在中途截斷", () => {
    const nodes = Array.from({ length: 30 }, (_, i) => ({
      id: `m${i}`,
      type: "message",
      text: `第 ${i + 1} 則`,
      next: i < 29 ? `m${i + 1}` : null,
    }));
    const def = flowDefinitionSchema.parse({ start: "m0", nodes });
    const result = startFlow(FLOW_ID, def, contact);
    expect(result.messages).toHaveLength(30);
    expect(result.messages.at(-1)!.text).toBe("第 30 則");
  });

  it("內建範本都能通過存檔檢查", () => {
    for (const template of FLOW_TEMPLATES) expect(flowDefinitionSchema.safeParse(template.definition).success).toBe(true);
  });

  it("轉真人步驟會標記需要人工處理", () => {
    const def = flowDefinitionSchema.parse({ start: "h", nodes: [{ id: "h", type: "handoff", text: "請稍候" }] });
    const result = startFlow(FLOW_ID, def, contact);
    expect(result.needsHuman).toBe(true);
    expect(result.state).toBeNull();
    expect(result.messages[0].text).toBe("請稍候");
  });
});

describe("輸入正規化", () => {
  it("Email 與電話", () => {
    expect(normalizeEmail("ＡＭＹ@example.com")).toBe("amy@example.com");
    expect(normalizeEmail("amy@example")).toBeNull();
    expect(normalizePhone("0912-345-678")).toBe("0912345678");
    expect(normalizePhone("+886 912 345 678")).toBe("+886912345678");
    expect(normalizePhone("12345")).toBeNull();
  });
});

describe("流程被修改之後", () => {
  const def = FLOW_TEMPLATES.find((t) => t.id === "follow-gate")!.definition;
  const contact = { tags: [], email: null, phone: null, fields: {}, is_follower: null, username: "amy", display_name: null };
  const flowId = "11111111-1111-4111-8111-111111111111";

  it("按鈕指向的步驟已被刪除時，不接續流程（交給後面的規則）", () => {
    const result = resumeAtNode(flowId, def, "deleted-step", contact);
    expect(result).toMatchObject({ unmatched: true, state: null, messages: [] });
  });

  it("顧客停留的步驟已被刪除時，不接續流程", () => {
    const state = { flow_id: flowId, node_id: "deleted-step", awaiting: "choice" as const, attempts: 0, started_at: new Date().toISOString() };
    expect(resumeWithText(def, state, "我已追蹤", contact)).toMatchObject({ unmatched: true, state: null });
  });

  it("顧客名稱含有 $& 這類符號時照原樣帶入", () => {
    expect(fillVariables("嗨 {{name}}！", { username: null, display_name: "$& $1" })).toBe("嗨 $& $1！");
  });
});
