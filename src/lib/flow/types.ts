import { z } from "zod";

// 私訊流程的資料格式。一個流程是一串節點，每個節點用 next（或分支）指向下一個節點。
// 上限依 Meta 規格訂定：Instagram 文字訊息最多 1000 bytes（中文每字 3 bytes），
// 按鈕標題超過 20 字會被截斷，一則訊息最多 3 個按鈕。

export const FLOW_LIMITS = {
  text: 300,
  title: 20,
  buttons: 3,
  quickReplies: 10,
  nodes: 40,
  tag: 30,
} as const;

const nodeId = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[A-Za-z0-9_-]+$/);
const nextId = nodeId.nullable();

const text = z.string().trim().min(1, "請輸入訊息內容").max(FLOW_LIMITS.text, `最多 ${FLOW_LIMITS.text} 字`);
const title = z.string().trim().min(1, "請輸入按鈕文字").max(FLOW_LIMITS.title, `最多 ${FLOW_LIMITS.title} 字`);
const tag = z.string().trim().min(1).max(FLOW_LIMITS.tag);

export const httpUrl = z
  .string()
  .trim()
  .max(500)
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" || url.protocol === "http:";
    } catch {
      return false;
    }
  }, "請輸入 http 或 https 開頭的網址");

export const buttonSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("url"), title, url: httpUrl }),
  z.object({ type: z.literal("postback"), title, next: nodeId }),
]);

export const quickReplySchema = z.object({ title, next: nodeId });

export const messageNodeSchema = z.object({
  id: nodeId,
  type: z.literal("message"),
  text,
  buttons: z.array(buttonSchema).max(FLOW_LIMITS.buttons).default([]),
  quickReplies: z.array(quickReplySchema).max(FLOW_LIMITS.quickReplies).default([]),
  next: nextId.default(null),
});

export const collectNodeSchema = z.object({
  id: nodeId,
  type: z.literal("collect"),
  field: z.enum(["email", "phone", "text"]),
  prompt: text,
  retry: text,
  /** field 為 text 時，答案存到顧客自訂欄位的名稱 */
  saveAs: z
    .string()
    .trim()
    .max(30)
    .regex(/^[^\s{}]*$/, "欄位名稱不能有空白")
    .default(""),
  next: nextId.default(null),
});

export const conditionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("is_follower") }),
  z.object({ kind: z.literal("has_tag"), tag }),
  z.object({ kind: z.literal("has_email") }),
  z.object({ kind: z.literal("has_phone") }),
]);

export const conditionNodeSchema = z.object({
  id: nodeId,
  type: z.literal("condition"),
  check: conditionSchema,
  yes: nextId.default(null),
  no: nextId.default(null),
});

export const tagNodeSchema = z.object({
  id: nodeId,
  type: z.literal("tag"),
  add: z.array(tag).max(10).default([]),
  remove: z.array(tag).max(10).default([]),
  next: nextId.default(null),
});

export const handoffNodeSchema = z.object({
  id: nodeId,
  type: z.literal("handoff"),
  /** 轉真人時先告知顧客的話，可留空 */
  text: z.string().trim().max(FLOW_LIMITS.text).default(""),
});

export const nodeSchema = z.discriminatedUnion("type", [
  messageNodeSchema,
  collectNodeSchema,
  conditionNodeSchema,
  tagNodeSchema,
  handoffNodeSchema,
]);

export type FlowNode = z.infer<typeof nodeSchema>;
export type MessageNode = z.infer<typeof messageNodeSchema>;
export type CollectNode = z.infer<typeof collectNodeSchema>;
export type ConditionNode = z.infer<typeof conditionNodeSchema>;
export type TagNode = z.infer<typeof tagNodeSchema>;
export type HandoffNode = z.infer<typeof handoffNodeSchema>;
export type FlowButton = z.infer<typeof buttonSchema>;
export type FlowQuickReply = z.infer<typeof quickReplySchema>;
export type FlowCondition = z.infer<typeof conditionSchema>;

/** 這個節點會指向哪些節點 */
export function nodeTargets(node: FlowNode): (string | null)[] {
  switch (node.type) {
    case "message":
      return [
        node.next,
        ...node.buttons.flatMap((b) => (b.type === "postback" ? [b.next] : [])),
        ...node.quickReplies.map((q) => q.next),
      ];
    case "collect":
    case "tag":
      return [node.next];
    case "condition":
      return [node.yes, node.no];
    case "handoff":
      return [];
  }
}

/** 訊息節點是否帶有需要顧客點選的選項 */
export function hasChoices(node: MessageNode): boolean {
  return node.quickReplies.length > 0 || node.buttons.some((b) => b.type === "postback");
}

/** 不用等顧客回應就會自動接下去的步驟（訊息有選項時會停下來等顧客點選） */
function autoTargets(node: FlowNode): (string | null)[] {
  switch (node.type) {
    case "message":
      return hasChoices(node) ? [] : [node.next];
    case "tag":
      return [node.next];
    case "condition":
      return [node.yes, node.no];
    case "collect":
    case "handoff":
      return [];
  }
}

/** 找出「不等顧客回應就繞回前面」的循環，回傳循環上其中一個步驟的代號；沒有循環回傳 null */
export function findAutoLoop(nodes: FlowNode[]): string | null {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const state = new Map<string, "visiting" | "done">();
  const visit = (id: string): string | null => {
    const seen = state.get(id);
    if (seen === "done") return null;
    if (seen === "visiting") return id;
    const node = byId.get(id);
    if (!node) return null;
    state.set(id, "visiting");
    for (const target of autoTargets(node)) {
      if (target === null) continue;
      const found = visit(target);
      if (found) return found;
    }
    state.set(id, "done");
    return null;
  };
  for (const node of nodes) {
    const found = visit(node.id);
    if (found) return found;
  }
  return null;
}

/**
 * 流程的結構檢查（步驟代號、連線是否存在）。執行流程時用這個讀取，
 * 之後新增的存檔規則就不會讓已經存好的流程整份讀不出來。
 */
export const flowStructureSchema = z
  .object({
    start: nextId,
    nodes: z.array(nodeSchema).max(FLOW_LIMITS.nodes, `最多 ${FLOW_LIMITS.nodes} 個步驟`),
  })
  .superRefine((def, ctx) => {
    const ids = new Set<string>();
    for (const node of def.nodes) {
      if (ids.has(node.id)) {
        ctx.addIssue({ code: "custom", message: `步驟代號重複：${node.id}` });
      }
      ids.add(node.id);
    }
    if (def.start !== null && !ids.has(def.start)) {
      ctx.addIssue({ code: "custom", message: "起始步驟不存在" });
    }
    if (def.nodes.length > 0 && def.start === null) {
      ctx.addIssue({ code: "custom", message: "請指定起始步驟" });
    }
    for (const node of def.nodes) {
      for (const target of nodeTargets(node)) {
        if (target !== null && !ids.has(target)) {
          ctx.addIssue({ code: "custom", message: `步驟「${node.id}」指向不存在的步驟` });
        }
      }
      if (node.type === "collect" && node.field === "text" && node.saveAs === "") {
        ctx.addIssue({ code: "custom", message: "收集文字答案時，請填寫要存入的欄位名稱" });
      }
    }
  });

/** 存檔用：結構檢查，再加上「不能不等顧客回應就繞回前面」 */
export const flowDefinitionSchema = flowStructureSchema.superRefine((def, ctx) => {
    const loop = findAutoLoop(def.nodes);
    if (loop) {
      ctx.addIssue({
        code: "custom",
        // 帶上步驟的位置，編輯器會顯示成「第 N 步」。
        path: ["nodes", def.nodes.findIndex((n) => n.id === loop)],
        message: "這一步會不停重複：中間沒有任何一步等顧客回應就繞回來了。請在中間加上按鈕或收集資料的步驟，或改接到別的步驟",
      });
    }
  });

export type FlowDefinition = z.infer<typeof flowDefinitionSchema>;

export const EMPTY_FLOW: FlowDefinition = { start: null, nodes: [] };

/**
 * 讀取已存的流程。用結構檢查就好：存檔規則變嚴之前存下的流程（例如含循環）仍然讀得出來，
 * 執行時遇到循環會停止並記錄錯誤，不會變成一個什麼都不做的空流程。
 */
export function parseFlowDefinition(value: unknown): FlowDefinition {
  const parsed = flowStructureSchema.safeParse(value);
  return parsed.success ? parsed.data : EMPTY_FLOW;
}

/** 顧客進行到一半的流程狀態，存在 contacts.flow_state */
export const flowStateSchema = z.object({
  flow_id: z.string().uuid(),
  node_id: nodeId,
  /** choice：等顧客點選項；input：等顧客輸入資料；any：等顧客回任何訊息後繼續 */
  awaiting: z.enum(["choice", "input", "any"]),
  attempts: z.number().int().min(0).default(0),
  started_at: z.string(),
});
export type FlowState = z.infer<typeof flowStateSchema>;

export function parseFlowState(value: unknown): FlowState | null {
  const parsed = flowStateSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const PAYLOAD_PATTERN = /^f:([0-9a-f-]{36}):([A-Za-z0-9_-]{1,40})$/;

/** 按鈕與快速回覆帶回來的資料：指出要接到哪個流程的哪個步驟 */
export function encodePayload(flowId: string, nodeId: string): string {
  return `f:${flowId}:${nodeId}`;
}

export function decodePayload(payload: string | null | undefined): { flowId: string; nodeId: string } | null {
  if (!payload) return null;
  const match = PAYLOAD_PATTERN.exec(payload);
  return match ? { flowId: match[1], nodeId: match[2] } : null;
}

/** 流程裡是否用到「是否已追蹤」的判斷（需要先向平台查詢追蹤狀態） */
export function usesFollowerCheck(def: FlowDefinition): boolean {
  return def.nodes.some((n) => n.type === "condition" && n.check.kind === "is_follower");
}

/**
 * 給編輯器用的提醒（不擋存檔）。
 * 留言觸發的第一則私訊，平台規定只能送一則，之後要等顧客回應才能繼續。
 */
export function flowWarnings(def: FlowDefinition): string[] {
  const warnings: string[] = [];
  const byId = new Map(def.nodes.map((n) => [n.id, n]));
  const start = def.start ? byId.get(def.start) : undefined;
  if (!start) return warnings;

  if (start.type === "message" && !hasChoices(start) && start.next) {
    warnings.push(
      "第一則訊息沒有按鈕或快速回覆：用在留言回覆時，顧客要先回覆任何訊息，後面的步驟才會送出。建議在第一則訊息加上按鈕。",
    );
  }
  if (start.type === "condition" || start.type === "tag") {
    warnings.push("起始步驟不是訊息：用在留言回覆時，建議第一步先送出一則訊息。");
  }

  const reachable = new Set<string>();
  const stack = [start.id];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    const node = byId.get(id);
    if (!node) continue;
    for (const target of nodeTargets(node)) if (target) stack.push(target);
  }
  const orphans = def.nodes.filter((n) => !reachable.has(n.id));
  if (orphans.length > 0) {
    warnings.push(`有 ${orphans.length} 個步驟沒有被任何步驟連到，不會被執行。`);
  }
  return warnings;
}
