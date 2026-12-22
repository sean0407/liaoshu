"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { deleteFlowAction, saveFlowAction } from "@/app/actions/flows";
import {
  FLOW_LIMITS,
  flowDefinitionSchema,
  flowWarnings,
  nodeTargets,
  type FlowButton,
  type FlowDefinition,
  type FlowNode,
  type MessageNode,
} from "@/lib/flow/types";
import { TagInput } from "./tag-input";

// 流程編輯器：把流程攤成一張「步驟清單」，由上往下編輯。第 1 步就是流程的起點。
// 每個步驟用下拉選單指定「接下來」要到哪一步，分支（按鈕、條件）也是一樣的做法。

const NEW = "__new";
const END = "";

const TYPE_LABEL: Record<FlowNode["type"], string> = {
  message: "傳送訊息",
  collect: "收集資料",
  condition: "條件判斷",
  tag: "貼標籤",
  handoff: "轉真人客服",
};

const TYPE_HELP: Record<FlowNode["type"], string> = {
  message: "傳一則文字訊息，可以加按鈕或快速回覆。",
  collect: "請顧客輸入 Email、手機或其他答案，存進私訊名單。",
  condition: "依顧客的狀態走不同的路，例如是否已追蹤。",
  tag: "幫顧客貼上或拿掉標籤，方便之後篩選與匯出。",
  handoff: "停止自動回覆，把對話放進收件匣等真人處理。",
};

const newId = () => `n_${Math.random().toString(36).slice(2, 8)}`;

function blankNode(type: FlowNode["type"]): FlowNode {
  const id = newId();
  switch (type) {
    case "message":
      return { id, type, text: "", buttons: [], quickReplies: [], next: null };
    case "collect":
      return { id, type, field: "email", prompt: "請輸入你的 Email：", retry: "格式好像不太對，請再輸入一次。", saveAs: "", next: null };
    case "condition":
      return { id, type, check: { kind: "is_follower" }, yes: null, no: null };
    case "tag":
      return { id, type, add: [], remove: [], next: null };
    case "handoff":
      return { id, type, text: "好的，已通知真人客服，請稍候。" };
  }
}

/** 讓起點排在第一個，其餘維持原本順序 */
function startFirst(def: FlowDefinition): FlowNode[] {
  const start = def.nodes.find((n) => n.id === def.start);
  return start ? [start, ...def.nodes.filter((n) => n.id !== start.id)] : def.nodes;
}

function summary(node: FlowNode): string {
  const cut = (s: string) => (s.length > 14 ? `${s.slice(0, 14)}…` : s);
  switch (node.type) {
    case "message":
      return node.text ? cut(node.text) : "（尚未填寫）";
    case "collect":
      return node.field === "email" ? "Email" : node.field === "phone" ? "手機號碼" : node.saveAs || "文字答案";
    case "condition":
      return node.check.kind === "is_follower"
        ? "是否已追蹤"
        : node.check.kind === "has_tag"
          ? `有沒有「${node.check.tag}」標籤`
          : node.check.kind === "has_email"
            ? "是否已留 Email"
            : "是否已留手機";
    case "tag":
      return [...node.add.map((t) => `+${t}`), ...node.remove.map((t) => `-${t}`)].join(" ") || "（尚未填寫）";
    case "handoff":
      return "交給真人";
  }
}

/** 刪掉一個步驟後，把指向它的連線清掉（必填目標的按鈕整顆拿掉） */
function detach(node: FlowNode, removedId: string): FlowNode {
  switch (node.type) {
    case "message":
      return {
        ...node,
        next: node.next === removedId ? null : node.next,
        buttons: node.buttons.filter((b) => b.type !== "postback" || b.next !== removedId),
        quickReplies: node.quickReplies.filter((q) => q.next !== removedId),
      };
    case "collect":
    case "tag":
      return { ...node, next: node.next === removedId ? null : node.next };
    case "condition":
      return { ...node, yes: node.yes === removedId ? null : node.yes, no: node.no === removedId ? null : node.no };
    case "handoff":
      return node;
  }
}

/** 「接下來」下拉選單 */
function TargetSelect({
  nodes,
  id,
  label,
  value,
  nodeId,
  required,
  onPick,
}: {
  nodes: FlowNode[];
    id: string;
    label: string;
    value: string | null;
    nodeId: string;
    required?: boolean;
    onPick: (value: string) => void;
}) {
  return (
    <div className="min-w-0">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <select id={id} className="field" value={value ?? END} onChange={(e) => onPick(e.target.value)}>
        {required ? null : <option value={END}>到這裡結束</option>}
        {nodes.map((n, i) => (
          <option key={n.id} value={n.id}>
            第 {i + 1} 步・{TYPE_LABEL[n.type]}：{summary(n)}
            {n.id === nodeId ? "（這一步）" : ""}
          </option>
        ))}
        <option value={NEW}>新增一個訊息步驟</option>
      </select>
    </div>
  );
}

export function FlowEditor({
  flowId,
  initialName,
  initialDefinition,
  usedBy,
}: {
  flowId: string;
  initialName: string;
  initialDefinition: FlowDefinition;
  usedBy: { campaigns: number; dmRules: number };
}) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [nodes, setNodes] = useState<FlowNode[]>(() => startFirst(initialDefinition));
  const [dirty, setDirty] = useState(false);
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{ tone: "info" | "error"; text: string } | null>(null);

  const definition: FlowDefinition = useMemo(() => ({ start: nodes[0]?.id ?? null, nodes }), [nodes]);
  const warnings = useMemo(() => flowWarnings(definition), [definition]);
  const referenced = useMemo(() => {
    const set = new Set<string>();
    for (const n of nodes) for (const t of nodeTargets(n)) if (t) set.add(t);
    return set;
  }, [nodes]);

  const change = (next: FlowNode[]) => {
    setNodes(next);
    setDirty(true);
    setFeedback(null);
  };
  const update = (id: string, patch: (node: FlowNode) => FlowNode) => change(nodes.map((n) => (n.id === id ? patch(n) : n)));

  /** 目標選單選了「新增步驟」時：在目前步驟後面插入一個新的訊息步驟，並回傳它的代號 */
  const resolveTarget = (value: string, afterId: string, apply: (target: string | null, list: FlowNode[]) => FlowNode[]) => {
    if (value !== NEW) {
      change(apply(value === END ? null : value, nodes));
      return;
    }
    if (nodes.length >= FLOW_LIMITS.nodes) {
      setFeedback({ tone: "error", text: `一個流程最多 ${FLOW_LIMITS.nodes} 個步驟。` });
      return;
    }
    const created = blankNode("message");
    const index = nodes.findIndex((n) => n.id === afterId);
    const list = [...nodes.slice(0, index + 1), created, ...nodes.slice(index + 1)];
    change(apply(created.id, list));
  };

  const addNode = (type: FlowNode["type"]) => {
    if (nodes.length >= FLOW_LIMITS.nodes) {
      setFeedback({ tone: "error", text: `一個流程最多 ${FLOW_LIMITS.nodes} 個步驟。` });
      return;
    }
    change([...nodes, blankNode(type)]);
  };

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= nodes.length) return;
    const list = [...nodes];
    [list[index], list[target]] = [list[target], list[index]];
    change(list);
  };

  const remove = (id: string) => {
    if (referenced.has(id) && !window.confirm("有其他步驟會接到這一步。刪除後那些連線會一起移除，確定要刪除嗎？")) return;
    change(nodes.filter((n) => n.id !== id).map((n) => detach(n, id)));
  };

  const save = () => {
    const parsed = flowDefinitionSchema.safeParse(definition);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const index = issue.path[0] === "nodes" && typeof issue.path[1] === "number" ? issue.path[1] : null;
      setFeedback({ tone: "error", text: index !== null ? `第 ${index + 1} 步：${issue.message}` : issue.message });
      return;
    }
    startTransition(async () => {
      const result = await saveFlowAction(flowId, name, parsed.data);
      if (result.error) setFeedback({ tone: "error", text: result.error });
      else {
        setDirty(false);
        setFeedback({ tone: "info", text: "已儲存流程。" });
        router.refresh();
      }
    });
  };

  const removeFlow = () => {
    if (!window.confirm(`確定要刪除「${name}」嗎？刪除後無法復原。`)) return;
    startTransition(async () => {
      const result = await deleteFlowAction(flowId);
      if (result.error) setFeedback({ tone: "error", text: result.error });
      else router.push("/app/flows");
    });
  };

  const renderMessage = (node: MessageNode) => {
    const setButtons = (buttons: FlowButton[]) => update(node.id, (n) => (n.type === "message" ? { ...n, buttons } : n));
    const setReplies = (quickReplies: MessageNode["quickReplies"]) =>
      update(node.id, (n) => (n.type === "message" ? { ...n, quickReplies } : n));
    const firstOther = nodes.find((n) => n.id !== node.id)?.id ?? null;

    return (
      <>
        <div>
          <label className="label" htmlFor={`${node.id}-text`}>
            訊息內容
          </label>
          <textarea
            id={`${node.id}-text`}
            className="field"
            rows={3}
            maxLength={FLOW_LIMITS.text}
            value={node.text}
            placeholder="例如：嗨 {{name}}！謝謝你的留言，連結在這裡："
            onChange={(e) => update(node.id, (n) => (n.type === "message" ? { ...n, text: e.target.value } : n))}
          />
          <p className="hint">
            可以用 {"{{name}}"} 帶入顧客名稱。{node.text.length}／{FLOW_LIMITS.text} 字
            {node.buttons.length > 0 && node.text.length > 80 ? "。有按鈕的訊息超過 80 字時，Instagram 上按鈕可能改用文字選項顯示。" : ""}
          </p>
        </div>

        <fieldset>
          <legend className="label">按鈕（最多 {FLOW_LIMITS.buttons} 個）</legend>
          <div className="space-y-2">
            {node.buttons.map((button, index) => (
              <div key={index} className="border-line-soft grid gap-2 rounded-md border p-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,9rem)_minmax(0,1fr)_auto] sm:items-end">
                <div>
                  <label className="label" htmlFor={`${node.id}-b${index}-title`}>
                    按鈕文字
                  </label>
                  <input
                    id={`${node.id}-b${index}-title`}
                    className="field"
                    maxLength={FLOW_LIMITS.title}
                    value={button.title}
                    onChange={(e) => setButtons(node.buttons.map((b, i) => (i === index ? { ...b, title: e.target.value } : b)))}
                  />
                </div>
                <div>
                  <label className="label" htmlFor={`${node.id}-b${index}-type`}>
                    點了之後
                  </label>
                  <select
                    id={`${node.id}-b${index}-type`}
                    className="field"
                    value={button.type}
                    onChange={(e) => {
                      if (e.target.value === button.type) return;
                      if (e.target.value === "url") {
                        setButtons(node.buttons.map((b, i) => (i === index ? { type: "url", title: b.title, url: "https://" } : b)));
                      } else {
                        resolveTarget(firstOther ?? NEW, node.id, (target, list) =>
                          list.map((n) =>
                            n.id === node.id && n.type === "message" && target
                              ? { ...n, buttons: n.buttons.map((b, i) => (i === index ? { type: "postback", title: b.title, next: target } : b)) }
                              : n,
                          ),
                        );
                      }
                    }}
                  >
                    <option value="url">開啟網址</option>
                    <option value="postback">繼續下一步</option>
                  </select>
                </div>
                {button.type === "url" ? (
                  <div className="min-w-0">
                    <label className="label" htmlFor={`${node.id}-b${index}-url`}>
                      網址
                    </label>
                    <input
                      id={`${node.id}-b${index}-url`}
                      className="field"
                      type="url"
                      inputMode="url"
                      maxLength={500}
                      value={button.url}
                      placeholder="https://"
                      onChange={(e) => setButtons(node.buttons.map((b, i) => (i === index && b.type === "url" ? { ...b, url: e.target.value } : b)))}
                    />
                  </div>
                ) : (
                  <TargetSelect
                    nodes={nodes}
                    id={`${node.id}-b${index}-next`}
                    label="接到"
                    value={button.next}
                    nodeId={node.id}
                    required
                    onPick={(value) =>
                      resolveTarget(value, node.id, (target, list) =>
                        list.map((n) =>
                          n.id === node.id && n.type === "message" && target
                            ? { ...n, buttons: n.buttons.map((b, i) => (i === index && b.type === "postback" ? { ...b, next: target } : b)) }
                            : n,
                        ),
                      )
                    }
                  />
                )}
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setButtons(node.buttons.filter((_, i) => i !== index))}>
                  移除
                </button>
              </div>
            ))}
            {node.buttons.length < FLOW_LIMITS.buttons ? (
              <button type="button" className="btn btn-sm" onClick={() => setButtons([...node.buttons, { type: "url", title: "", url: "https://" }])}>
                新增按鈕
              </button>
            ) : null}
          </div>
        </fieldset>

        <fieldset>
          <legend className="label">快速回覆（訊息下方的選項，最多 {FLOW_LIMITS.quickReplies} 個）</legend>
          <div className="space-y-2">
            {node.quickReplies.map((reply, index) => (
              <div key={index} className="border-line-soft grid gap-2 rounded-md border p-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto] sm:items-end">
                <div>
                  <label className="label" htmlFor={`${node.id}-q${index}-title`}>
                    選項文字
                  </label>
                  <input
                    id={`${node.id}-q${index}-title`}
                    className="field"
                    maxLength={FLOW_LIMITS.title}
                    value={reply.title}
                    onChange={(e) => setReplies(node.quickReplies.map((q, i) => (i === index ? { ...q, title: e.target.value } : q)))}
                  />
                </div>
                <TargetSelect
                    nodes={nodes}
                  id={`${node.id}-q${index}-next`}
                  label="接到"
                  value={reply.next}
                  nodeId={node.id}
                  required
                  onPick={(value) =>
                    resolveTarget(value, node.id, (target, list) =>
                      list.map((n) =>
                        n.id === node.id && n.type === "message" && target
                          ? { ...n, quickReplies: n.quickReplies.map((q, i) => (i === index ? { ...q, next: target } : q)) }
                          : n,
                      ),
                    )
                  }
                />
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setReplies(node.quickReplies.filter((_, i) => i !== index))}>
                  移除
                </button>
              </div>
            ))}
            {node.quickReplies.length < FLOW_LIMITS.quickReplies ? (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  resolveTarget(firstOther ?? NEW, node.id, (target, list) =>
                    list.map((n) =>
                      n.id === node.id && n.type === "message" && target ? { ...n, quickReplies: [...n.quickReplies, { title: "", next: target }] } : n,
                    ),
                  )
                }
              >
                新增快速回覆
              </button>
            ) : null}
          </div>
        </fieldset>

        <TargetSelect
                    nodes={nodes}
          id={`${node.id}-next`}
          label={node.buttons.some((b) => b.type === "postback") || node.quickReplies.length > 0 ? "顧客沒點選項、直接回文字時" : "送出後接著"}
          value={node.next}
          nodeId={node.id}
          onPick={(value) =>
            resolveTarget(value, node.id, (target, list) => list.map((n) => (n.id === node.id && n.type === "message" ? { ...n, next: target } : n)))
          }
        />
      </>
    );
  };

  const renderBody = (node: FlowNode) => {
    switch (node.type) {
      case "message":
        return renderMessage(node);
      case "collect":
        return (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor={`${node.id}-field`}>
                  要收集的資料
                </label>
                <select
                  id={`${node.id}-field`}
                  className="field"
                  value={node.field}
                  onChange={(e) =>
                    update(node.id, (n) => (n.type === "collect" ? { ...n, field: e.target.value as typeof n.field } : n))
                  }
                >
                  <option value="email">Email</option>
                  <option value="phone">手機號碼</option>
                  <option value="text">其他文字答案</option>
                </select>
              </div>
              {node.field === "text" ? (
                <div>
                  <label className="label" htmlFor={`${node.id}-save`}>
                    存到顧客的哪個欄位
                  </label>
                  <input
                    id={`${node.id}-save`}
                    className="field"
                    maxLength={30}
                    value={node.saveAs}
                    placeholder="例如：尺寸"
                    onChange={(e) => update(node.id, (n) => (n.type === "collect" ? { ...n, saveAs: e.target.value } : n))}
                  />
                </div>
              ) : null}
            </div>
            <div>
              <label className="label" htmlFor={`${node.id}-prompt`}>
                怎麼問顧客
              </label>
              <textarea
                id={`${node.id}-prompt`}
                className="field"
                rows={2}
                maxLength={FLOW_LIMITS.text}
                value={node.prompt}
                onChange={(e) => update(node.id, (n) => (n.type === "collect" ? { ...n, prompt: e.target.value } : n))}
              />
            </div>
            {node.field !== "text" ? (
              <div>
                <label className="label" htmlFor={`${node.id}-retry`}>
                  格式不對時怎麼說
                </label>
                <textarea
                  id={`${node.id}-retry`}
                  className="field"
                  rows={2}
                  maxLength={FLOW_LIMITS.text}
                  value={node.retry}
                  onChange={(e) => update(node.id, (n) => (n.type === "collect" ? { ...n, retry: e.target.value } : n))}
                />
                <p className="hint">連續 3 次格式不對就會結束這個流程。</p>
              </div>
            ) : null}
            <TargetSelect
                    nodes={nodes}
              id={`${node.id}-next`}
              label="收到答案後接著"
              value={node.next}
              nodeId={node.id}
              onPick={(value) =>
                resolveTarget(value, node.id, (target, list) => list.map((n) => (n.id === node.id && n.type === "collect" ? { ...n, next: target } : n)))
              }
            />
          </>
        );
      case "condition":
        return (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor={`${node.id}-kind`}>
                  判斷什麼
                </label>
                <select
                  id={`${node.id}-kind`}
                  className="field"
                  value={node.check.kind}
                  onChange={(e) => {
                    const kind = e.target.value;
                    update(node.id, (n) =>
                      n.type === "condition"
                        ? { ...n, check: kind === "has_tag" ? { kind, tag: "" } : ({ kind } as typeof n.check) }
                        : n,
                    );
                  }}
                >
                  <option value="is_follower">顧客是否已追蹤帳號</option>
                  <option value="has_tag">顧客有沒有某個標籤</option>
                  <option value="has_email">顧客是否已留 Email</option>
                  <option value="has_phone">顧客是否已留手機</option>
                </select>
              </div>
              {node.check.kind === "has_tag" ? (
                <div>
                  <label className="label" htmlFor={`${node.id}-tag`}>
                    標籤名稱
                  </label>
                  <input
                    id={`${node.id}-tag`}
                    className="field"
                    maxLength={FLOW_LIMITS.tag}
                    value={node.check.tag}
                    onChange={(e) =>
                      update(node.id, (n) => (n.type === "condition" ? { ...n, check: { kind: "has_tag", tag: e.target.value } } : n))
                    }
                  />
                </div>
              ) : null}
            </div>
            {node.check.kind === "is_follower" ? (
              <p className="hint">
                Instagram 要顧客傳過訊息或點過按鈕後才查得到追蹤狀態，所以這一步請放在按鈕之後。Facebook 粉專沒有追蹤狀態可查，一律視為「是」。
              </p>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <TargetSelect
                    nodes={nodes}
                id={`${node.id}-yes`}
                label="是，接著"
                value={node.yes}
                nodeId={node.id}
                onPick={(value) =>
                  resolveTarget(value, node.id, (target, list) => list.map((n) => (n.id === node.id && n.type === "condition" ? { ...n, yes: target } : n)))
                }
              />
              <TargetSelect
                    nodes={nodes}
                id={`${node.id}-no`}
                label="否，接著"
                value={node.no}
                nodeId={node.id}
                onPick={(value) =>
                  resolveTarget(value, node.id, (target, list) => list.map((n) => (n.id === node.id && n.type === "condition" ? { ...n, no: target } : n)))
                }
              />
            </div>
          </>
        );
      case "tag":
        return (
          <>
            <TagInput
              label="貼上標籤"
              value={node.add}
              max={10}
              maxLength={FLOW_LIMITS.tag}
              placeholder="輸入後按 Enter，例如 已領取"
              onChange={(add) => update(node.id, (n) => (n.type === "tag" ? { ...n, add } : n))}
            />
            <TagInput
              label="拿掉標籤"
              value={node.remove}
              max={10}
              maxLength={FLOW_LIMITS.tag}
              onChange={(removeTags) => update(node.id, (n) => (n.type === "tag" ? { ...n, remove: removeTags } : n))}
            />
            <TargetSelect
                    nodes={nodes}
              id={`${node.id}-next`}
              label="接著"
              value={node.next}
              nodeId={node.id}
              onPick={(value) =>
                resolveTarget(value, node.id, (target, list) => list.map((n) => (n.id === node.id && n.type === "tag" ? { ...n, next: target } : n)))
              }
            />
          </>
        );
      case "handoff":
        return (
          <div>
            <label className="label" htmlFor={`${node.id}-text`}>
              先跟顧客說什麼（可留空）
            </label>
            <textarea
              id={`${node.id}-text`}
              className="field"
              rows={2}
              maxLength={FLOW_LIMITS.text}
              value={node.text}
              onChange={(e) => update(node.id, (n) => (n.type === "handoff" ? { ...n, text: e.target.value } : n))}
            />
            <p className="hint">之後這位顧客的訊息不會再自動回覆，會出現在收件匣的「待真人回覆」。</p>
          </div>
        );
    }
  };

  return (
    <div>
      <div className="mb-6 max-w-md">
        <label className="label" htmlFor="flow-name">
          流程名稱
        </label>
        <input
          id="flow-name"
          className="field"
          maxLength={120}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setDirty(true);
          }}
        />
      </div>

      {warnings.length > 0 ? (
        <div className="notice notice-warn mb-5">
          <ul className="list-disc space-y-1 pl-5">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {nodes.length === 0 ? (
        <p className="panel muted px-5 py-8 text-center">這個流程還沒有任何步驟。從下面選一種步驟開始。</p>
      ) : (
        <ol className="space-y-4">
          {nodes.map((node, index) => (
            <li key={node.id} className="panel p-4 sm:p-5">
              <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="bg-ink flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[0.84rem] font-medium text-white" aria-hidden="true">
                  {index + 1}
                </span>
                <h2 className="section-title">
                  <span className="sr-only">第 {index + 1} 步：</span>
                  {TYPE_LABEL[node.type]}
                </h2>
                {index === 0 ? <span className="status status-on">流程從這裡開始</span> : null}
                {index > 0 && !referenced.has(node.id) ? <span className="status status-warn">沒有步驟接到這裡</span> : null}
                <span className="ml-auto flex items-center gap-1">
                  <button type="button" className="btn btn-sm btn-ghost" disabled={index === 0} onClick={() => move(index, -1)}>
                    上移
                  </button>
                  <button type="button" className="btn btn-sm btn-ghost" disabled={index === nodes.length - 1} onClick={() => move(index, 1)}>
                    下移
                  </button>
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => remove(node.id)}>
                    刪除
                  </button>
                </span>
              </div>
              <div className="space-y-4">{renderBody(node)}</div>
            </li>
          ))}
        </ol>
      )}

      <section className="mt-6">
        <h2 className="label">新增步驟</h2>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {(Object.keys(TYPE_LABEL) as FlowNode["type"][]).map((type) => (
            <button
              key={type}
              type="button"
              className="border-line bg-surface hover:border-ink rounded-md border px-3 py-2.5 text-left"
              onClick={() => addNode(type)}
            >
              <span className="block font-medium">{TYPE_LABEL[type]}</span>
              <span className="muted block text-[0.84rem]">{TYPE_HELP[type]}</span>
            </button>
          ))}
        </div>
      </section>

      {feedback ? (
        <p role={feedback.tone === "error" ? "alert" : "status"} className={`notice mt-6 ${feedback.tone === "error" ? "notice-error" : "notice-info"}`}>
          {feedback.text}
        </p>
      ) : null}
      <div className="border-line bg-paper sticky bottom-0 mt-6 flex flex-wrap items-center gap-2 border-t py-4">
        <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>
          {pending ? "處理中…" : "儲存流程"}
        </button>
        {dirty ? <span className="muted text-[0.86rem]">有尚未儲存的變更</span> : null}
        <Link href="/app/simulator" className="btn">
          到模擬測試試跑
        </Link>
        <button type="button" className="btn btn-danger ml-auto" disabled={pending} onClick={removeFlow}>
          刪除流程
        </button>
      </div>
      <p className="faint text-[0.84rem]">
        {usedBy.campaigns + usedBy.dmRules === 0
          ? "目前沒有活動或私訊規則使用這個流程。"
          : `目前有 ${usedBy.campaigns} 個留言活動、${usedBy.dmRules} 個私訊規則使用這個流程，儲存後立即生效。`}
      </p>
    </div>
  );
}
