import { nodeTargets, type FlowNode } from "./types";

// 流程編輯器把流程當成一段對話來走：從第一步開始，照粉絲點的選項一路走下去。

/** 從一步出去的路：next 接著、yes／no 條件的兩邊、b0 第 1 顆按鈕、q0 第 1 個快速回覆 */
export type Way = "next" | "yes" | "no" | `b${number}` | `q${number}`;
export type Chosen = Record<string, Way>;
export type Walked = { node: FlowNode; way: Way | null; target: string | null };

/** 這一步有哪些路可以走，第一條是預設 */
export function waysOf(node: FlowNode): Way[] {
  switch (node.type) {
    case "message":
      return [...node.buttons.flatMap((b, i): Way[] => (b.type === "postback" ? [`b${i}`] : [])), ...node.quickReplies.map((_, i): Way => `q${i}`), "next"];
    case "condition":
      return ["yes", "no"];
    case "collect":
    case "tag":
      return ["next"];
    case "handoff":
      return [];
  }
}

export function targetOf(node: FlowNode, way: Way): string | null {
  if (node.type === "condition") return way === "yes" ? node.yes : way === "no" ? node.no : null;
  if (node.type === "handoff") return null;
  if (way === "next") return node.next;
  if (node.type !== "message") return null;
  const index = Number(way.slice(1));
  const button = node.buttons[index];
  return way[0] === "b" ? (button?.type === "postback" ? button.next : null) : (node.quickReplies[index]?.next ?? null);
}

/** 換掉其中一條路的目的地。按鈕和快速回覆一定要有目的地，給 null 就不動 */
export function withTarget(node: FlowNode, way: Way, target: string | null): FlowNode {
  if (node.type === "condition") return way === "yes" || way === "no" ? { ...node, [way]: target } : node;
  if (node.type === "handoff") return node;
  if (way === "next") return { ...node, next: target };
  if (node.type !== "message" || target === null) return node;
  const index = Number(way.slice(1));
  return way[0] === "b"
    ? { ...node, buttons: node.buttons.map((b, i) => (i === index ? { type: "postback", title: b.title, next: target } : b)) }
    : { ...node, quickReplies: node.quickReplies.map((q, i) => (i === index ? { ...q, next: target } : q)) };
}

/** 這一步目前走哪條路：選過的，沒選過就是第一條 */
export function wayFor(node: FlowNode, chosen: Chosen): Way | null {
  const ways = waysOf(node);
  return ways.find((way) => way === chosen[node.id]) ?? ways[0] ?? null;
}

/** 照選好的路走一遍，走到結束或繞回走過的地方為止 */
export function walk(nodes: FlowNode[], chosen: Chosen): Walked[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const steps: Walked[] = [];
  const seen = new Set<string>();
  let node = nodes.at(0);
  while (node && !seen.has(node.id)) {
    seen.add(node.id);
    const way = wayFor(node, chosen);
    const target = way && targetOf(node, way);
    steps.push({ node, way, target });
    node = target ? byId.get(target) : undefined;
  }
  return steps;
}

/** 走到某一步要選哪些路；走不到就回 null */
export function pathTo(nodes: FlowNode[], id: string): Chosen | null {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const queue: [string, Chosen][] = nodes[0] ? [[nodes[0].id, {}]] : [];
  const seen = new Set<string>();
  for (let item = queue.shift(); item; item = queue.shift()) {
    const [at, chosen] = item;
    if (at === id) return chosen;
    const node = byId.get(at);
    if (!node || seen.has(at)) continue;
    seen.add(at);
    for (const way of waysOf(node)) {
      const target = targetOf(node, way);
      if (target) queue.push([target, { ...chosen, [at]: way }]);
    }
  }
  return null;
}

/** 從第一步怎麼走都走不到的步驟 */
export function unreachable(nodes: FlowNode[]): FlowNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const stack = nodes[0] ? [nodes[0].id] : [];
  for (let id = stack.pop(); id; id = stack.pop()) {
    const node = byId.get(id);
    if (!node || seen.has(id)) continue;
    seen.add(id);
    stack.push(...nodeTargets(node).filter((t): t is string => t !== null));
  }
  return nodes.filter((n) => !seen.has(n.id));
}

/** 在一條路上插進新的一步，新的那一步接手原本的目的地。after 是 null 就放到最前面 */
export function insertStep(nodes: FlowNode[], after: { id: string; way: Way } | null, created: FlowNode): FlowNode[] {
  const from = after && nodes.find((n) => n.id === after.id);
  const target = after ? (from ? targetOf(from, after.way) : null) : (nodes[0]?.id ?? null);
  const first = waysOf(created)[0];
  // 新選項先指著自己佔位，新的一步不能接回去，粉絲會一直收到同一則
  const node = target && first && target !== after?.id ? withTarget(created, first, target) : created;
  if (!after) return [node, ...nodes];
  const at = nodes.findIndex((n) => n.id === after.id);
  return [...nodes.slice(0, at), withTarget(nodes[at], after.way, node.id), node, ...nodes.slice(at + 1)];
}

/** 拿掉一步，前後接起來。這一步自己沒有下一步時，指向它的按鈕只好一起拿掉 */
export function removeStep(nodes: FlowNode[], id: string): FlowNode[] {
  const gone = nodes.find((n) => n.id === id);
  if (!gone) return nodes;
  const next = waysOf(gone).map((way) => targetOf(gone, way)).find((target) => target && target !== id) ?? null;
  const swap = (target: string | null) => (target === id ? next : target);
  /** 自動接下去的路不能接回自己，會一直重複 */
  const flow = (self: string, target: string | null) => (target === id && next === self ? null : swap(target));
  const rest = nodes
    .filter((n) => n.id !== id)
    .map((node): FlowNode => {
      switch (node.type) {
        case "message":
          return {
            ...node,
            next: flow(node.id, node.next),
            buttons: node.buttons.flatMap((b): typeof node.buttons => {
              if (b.type === "url") return [b];
              const target = swap(b.next);
              return target ? [{ ...b, next: target }] : [];
            }),
            quickReplies: node.quickReplies.flatMap((q) => {
              const target = swap(q.next);
              return target ? [{ ...q, next: target }] : [];
            }),
          };
        case "condition":
          return { ...node, yes: flow(node.id, node.yes), no: flow(node.id, node.no) };
        case "handoff":
          return node;
        default:
          return { ...node, next: flow(node.id, node.next) };
      }
    });
  // 拿掉第一步時，由它的下一步接著當開頭
  const start = nodes[0].id === id && next ? rest.find((n) => n.id === next) : undefined;
  return start ? [start, ...rest.filter((n) => n !== start)] : rest;
}
