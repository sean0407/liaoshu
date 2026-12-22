import {
  encodePayload,
  FLOW_LIMITS,
  hasChoices,
  type FlowCondition,
  type FlowDefinition,
  type FlowNode,
  type FlowState,
  type MessageNode,
} from "./types";

// 流程執行器：純函式，不碰資料庫也不打 API。
// 給它流程定義、顧客目前的資料與顧客的輸入，回傳「要送出的訊息、要更新的顧客資料、新的流程狀態」。

export type OutButton =
  | { type: "url"; title: string; url: string }
  | { type: "postback"; title: string; payload: string };

export type OutMessage = {
  text: string;
  buttons: OutButton[];
  quickReplies: { title: string; payload: string }[];
};

export type ContactView = {
  tags: string[];
  email: string | null;
  phone: string | null;
  fields: Record<string, string>;
  /** null 代表還不知道；判斷時當成未追蹤 */
  is_follower: boolean | null;
  username: string | null;
  display_name: string | null;
};

export type ContactPatch = {
  tags?: string[];
  email?: string;
  phone?: string;
  fields?: Record<string, string>;
};

export type RunResult = {
  messages: OutMessage[];
  patch: ContactPatch;
  state: FlowState | null;
  needsHuman: boolean;
  /** 顧客的文字沒有對應到任何等待中的選項，呼叫端可以改交給關鍵字規則或 AI */
  unmatched: boolean;
};

export type RunOptions = {
  /**
   * 留言觸發的私訊回覆只能送一則：送出第一則後就停下來，
   * 等顧客回應（點按鈕或回任何訊息）再繼續。
   */
  singleMessage?: boolean;
  now?: Date;
};

// 存檔時已擋掉「不等顧客回應就繞回前面」的循環，所以一次最多把每個步驟各走一遍；
// 超過就是存檔規則上線前留下的循環流程，停止執行並回報錯誤。
const MAX_STEPS = FLOW_LIMITS.nodes + 1;
const MAX_INPUT_ATTEMPTS = 3;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeEmail(input: string): string | null {
  const value = input.normalize("NFKC").trim().toLowerCase();
  return value.length <= 254 && EMAIL_PATTERN.test(value) ? value : null;
}

/** 接受台灣手機（09xxxxxxxx）與帶國碼的號碼，回傳只含數字與開頭 + 的格式 */
export function normalizePhone(input: string): string | null {
  const value = input.normalize("NFKC").replace(/[\s\-().]/g, "");
  if (/^09\d{8}$/.test(value)) return value;
  if (/^\+\d{8,15}$/.test(value)) return value;
  if (/^0\d{8,9}$/.test(value)) return value;
  return null;
}

/** 把訊息裡的 {{name}} 換成顧客名稱 */
export function fillVariables(text: string, contact: Pick<ContactView, "username" | "display_name">): string {
  const name = contact.display_name || contact.username || "";
  // 還不知道名稱時，連同前面的空白一起拿掉，避免出現「嗨 ！」。
  if (!name) return text.replace(/[ \u3000]*\{\{\s*name\s*\}\}/g, "").trim();
  // 用函式回傳，顧客名稱裡的「$&」之類不會被當成替換語法。
  return text.replace(/\{\{\s*name\s*\}\}/g, () => name).trim();
}

function evaluate(check: FlowCondition, contact: ContactView): boolean {
  switch (check.kind) {
    case "is_follower":
      return contact.is_follower === true;
    case "has_tag":
      return contact.tags.includes(check.tag);
    case "has_email":
      return Boolean(contact.email);
    case "has_phone":
      return Boolean(contact.phone);
  }
}

function toOutMessage(flowId: string, node: MessageNode, contact: ContactView): OutMessage {
  return {
    text: fillVariables(node.text, contact) || node.text,
    buttons: node.buttons.map((b) =>
      b.type === "url"
        ? { type: "url", title: b.title, url: b.url }
        : { type: "postback", title: b.title, payload: encodePayload(flowId, b.next) },
    ),
    quickReplies: node.quickReplies.map((q) => ({
      title: q.title,
      payload: encodePayload(flowId, q.next),
    })),
  };
}

function applyPatch(contact: ContactView, patch: ContactPatch): ContactView {
  return {
    ...contact,
    tags: patch.tags ?? contact.tags,
    email: patch.email ?? contact.email,
    phone: patch.phone ?? contact.phone,
    fields: patch.fields ?? contact.fields,
  };
}

function emptyResult(): RunResult {
  return { messages: [], patch: {}, state: null, needsHuman: false, unmatched: false };
}

/** 流程被改過、顧客停留的步驟已經不存在：結束這個流程，把訊息交給後面的規則處理 */
function staleResult(): RunResult {
  return { ...emptyResult(), unmatched: true };
}

/** 從指定步驟開始往下跑，直到需要等顧客回應或流程結束 */
function run(
  flowId: string,
  def: FlowDefinition,
  startNodeId: string | null,
  contactInput: ContactView,
  options: RunOptions,
  seed: RunResult = emptyResult(),
): RunResult {
  const byId = new Map<string, FlowNode>(def.nodes.map((n) => [n.id, n]));
  const now = (options.now ?? new Date()).toISOString();
  const result = seed;
  let contact = applyPatch(contactInput, result.patch);
  let current = startNodeId;

  const waitAt = (nodeId: string, awaiting: FlowState["awaiting"]): RunResult => {
    result.state = { flow_id: flowId, node_id: nodeId, awaiting, attempts: 0, started_at: now };
    return result;
  };

  for (let step = 0; current !== null; step += 1) {
    // 走不完代表流程裡有循環（舊資料或繞過檢查）。寧可整個不送，也不要把同一則訊息重複送出去。
    if (step >= MAX_STEPS) throw new Error("流程的步驟不停重複，已停止執行。請到流程編輯器檢查步驟的連接。");
    const node = byId.get(current);
    if (!node) break;

    switch (node.type) {
      case "message": {
        result.messages.push(toOutMessage(flowId, node, contact));
        if (hasChoices(node)) return waitAt(node.id, "choice");
        if (node.next === null) return result;
        if (options.singleMessage) return waitAt(node.next, "any");
        current = node.next;
        break;
      }
      case "collect": {
        result.messages.push({ text: fillVariables(node.prompt, contact) || node.prompt, buttons: [], quickReplies: [] });
        return waitAt(node.id, "input");
      }
      case "condition": {
        current = evaluate(node.check, contact) ? node.yes : node.no;
        break;
      }
      case "tag": {
        const tags = new Set(contact.tags);
        for (const t of node.add) tags.add(t);
        for (const t of node.remove) tags.delete(t);
        result.patch.tags = [...tags];
        contact = applyPatch(contact, result.patch);
        current = node.next;
        break;
      }
      case "handoff": {
        if (node.text) result.messages.push({ text: node.text, buttons: [], quickReplies: [] });
        result.needsHuman = true;
        // 轉真人後流程結束，不留等待狀態。
        result.state = null;
        return result;
      }
    }
  }
  return result;
}

/** 從頭開始一個流程 */
export function startFlow(
  flowId: string,
  def: FlowDefinition,
  contact: ContactView,
  options: RunOptions = {},
): RunResult {
  return run(flowId, def, def.start, contact, options);
}

/** 顧客點了按鈕或快速回覆：直接從該選項指向的步驟繼續 */
export function resumeAtNode(
  flowId: string,
  def: FlowDefinition,
  nodeId: string,
  contact: ContactView,
  options: RunOptions = {},
): RunResult {
  if (!def.nodes.some((n) => n.id === nodeId)) return staleResult();
  return run(flowId, def, nodeId, contact, options);
}

function sameText(a: string, b: string): boolean {
  const norm = (s: string) => s.normalize("NFKC").trim().toLowerCase();
  return norm(a) === norm(b);
}

/** 顧客傳了文字：依目前的等待狀態決定怎麼接下去 */
export function resumeWithText(
  def: FlowDefinition,
  state: FlowState,
  input: string,
  contact: ContactView,
  options: RunOptions = {},
): RunResult {
  const node = def.nodes.find((n) => n.id === state.node_id);
  if (!node) return staleResult();

  if (state.awaiting === "any") {
    return run(state.flow_id, def, node.id, contact, options);
  }

  if (state.awaiting === "choice") {
    if (node.type !== "message") return staleResult();
    // 有些情況按鈕無法顯示（例如訊息被降級成純文字），顧客直接打出選項文字也算數。
    const options_ = [
      ...node.buttons.flatMap((b) => (b.type === "postback" ? [{ title: b.title, next: b.next }] : [])),
      ...node.quickReplies,
    ];
    const picked = options_.find((o) => sameText(o.title, input));
    if (picked) return run(state.flow_id, def, picked.next, contact, options);
    return { ...emptyResult(), state, unmatched: true };
  }

  // awaiting === "input"
  if (node.type !== "collect") return staleResult();
  const seed = emptyResult();
  let ok = false;
  if (node.field === "email") {
    const email = normalizeEmail(input);
    if (email) {
      seed.patch.email = email;
      ok = true;
    }
  } else if (node.field === "phone") {
    const phone = normalizePhone(input);
    if (phone) {
      seed.patch.phone = phone;
      ok = true;
    }
  } else {
    const answer = input.trim().slice(0, 500);
    if (answer) {
      seed.patch.fields = { ...contact.fields, [node.saveAs]: answer };
      ok = true;
    }
  }

  if (ok) return run(state.flow_id, def, node.next, contact, options, seed);

  const attempts = state.attempts + 1;
  if (attempts >= MAX_INPUT_ATTEMPTS) {
    // 連續輸入錯誤就結束等待（state 為 null），避免顧客之後每句話都被當成答案；
    // 這句話改交給關鍵字規則或 AI 處理。
    return { ...emptyResult(), unmatched: true };
  }
  return {
    ...emptyResult(),
    messages: [{ text: node.retry, buttons: [], quickReplies: [] }],
    state: { ...state, attempts },
  };
}
