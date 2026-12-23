import { describe, expect, it } from "vitest";
import type { FlowNode, MessageNode } from "@/lib/flow/types";
import { insertStep, pathTo, removeStep, targetOf, unreachable, walk, withTarget } from "@/lib/flow/walk";

const message = (id: string, patch: Partial<MessageNode> = {}): MessageNode => ({ id, type: "message", text: id, buttons: [], quickReplies: [], next: null, ...patch });
const FLOW: FlowNode[] = [
  message("hi", { buttons: [{ type: "postback", title: "要", next: "ask" }, { type: "url", title: "官網", url: "https://a.test" }], quickReplies: [{ title: "不要", next: "bye" }] }),
  { id: "ask", type: "condition", check: { kind: "has_email" }, yes: "gift", no: "bye" },
  message("gift"),
  message("bye", { next: "hi" }),
];
const ids = (nodes: FlowNode[], chosen = {}) => walk(nodes, chosen).map((s) => s.node.id);

describe("流程走一遍", () => {
  it("預設走第一條路，換選項就走另一條；繞回走過的地方就停", () => {
    expect(ids(FLOW)).toEqual(["hi", "ask", "gift"]);
    expect(ids(FLOW, { ask: "no" })).toEqual(["hi", "ask", "bye"]);
    expect(walk(FLOW, { hi: "q0" }).at(-1)).toMatchObject({ way: "next", target: "hi" });
    expect(ids(FLOW, { hi: "next" })).toEqual(["hi"]);
    // 選過的按鈕被刪掉了，就回到預設
    expect(ids(FLOW, { hi: "b7" })).toEqual(["hi", "ask", "gift"]);
    expect(ids([])).toEqual([]);
  });

  it("找得到走去某一步的路；沒接到的步驟列得出來", () => {
    const path = pathTo(FLOW, "bye")!;
    expect(ids(FLOW, path)).toContain("bye");
    expect(pathTo([...FLOW, message("lost")], "lost")).toBeNull();
    expect(unreachable([...FLOW, message("lost")]).map((n) => n.id)).toEqual(["lost"]);
  });

  it("插進中間：前面接到它，它接手原本的目的地", () => {
    const next = insertStep(FLOW, { id: "ask", way: "no" }, message("new"));
    expect(ids(next, { ask: "no" })).toEqual(["hi", "ask", "new", "bye"]);
    expect(ids(insertStep(FLOW, null, message("new")))).toEqual(["new", "hi", "ask", "gift"]);
    const branch = insertStep(FLOW, { id: "hi", way: "b0" }, { id: "c", type: "condition", check: { kind: "is_follower" }, yes: null, no: null });
    expect(ids(branch)).toEqual(["hi", "c", "ask", "gift"]);
  });

  it("新加的選項先指著自己佔位，插進的新步驟不會繞回來", () => {
    const next = insertStep([message("a", { quickReplies: [{ title: "", next: "a" }] })], { id: "a", way: "q0" }, message("new"));
    expect(walk(next, { a: "q0" }).at(-1)).toMatchObject({ node: { id: "new" }, target: null });
  });

  it("刪掉一步，前後接起來；沒有下一步時指向它的選項一起拿掉", () => {
    expect(ids(removeStep(FLOW, "ask"))).toEqual(["hi", "gift"]);
    const noGift = removeStep(removeStep(FLOW, "ask"), "gift");
    expect(noGift[0]).toMatchObject({ buttons: [{ type: "url" }] });
    expect(ids(removeStep(FLOW, "hi"))[0]).toBe("ask");
    // 刪掉中間那步後不能自動接回自己，會一直重複傳
    const loop = [message("a", { next: "b" }), message("b", { next: "a" })];
    expect(targetOf(removeStep(loop, "b")[0], "next")).toBeNull();
  });

  it("按鈕一定要有目的地，不能改成沒有", () => {
    expect(withTarget(FLOW[0], "b0", null)).toBe(FLOW[0]);
    expect(targetOf(withTarget(FLOW[1], "yes", null), "yes")).toBeNull();
  });
});
