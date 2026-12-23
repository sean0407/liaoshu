"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { deleteFlowAction, saveFlowAction } from "@/app/actions/flows";
import { FLOW_LIMITS, flowDefinitionSchema, flowWarnings, hasChoices, type CollectNode, type FlowDefinition, type FlowNode, type MessageNode } from "@/lib/flow/types";
import { insertStep, pathTo, removeStep, targetOf, unreachable, walk, wayFor, withTarget, type Chosen, type Way } from "@/lib/flow/walk";
import { BubbleText } from "./chat-edit";
import { Slot } from "./slot";
import { TagInput } from "./tag-input";

// 私訊流程編輯器：對話本身就是編輯器。點粉絲會點的按鈕，下面就接到那條路；每兩則中間的「＋」可以插進新的一步。

const TYPE_LABEL: Record<FlowNode["type"], string> = {
  message: "傳一則訊息",
  collect: "問 Email、手機或答案",
  condition: "看條件走不同路",
  tag: "貼標籤",
  handoff: "交給真人",
};
const FIELD: Record<CollectNode["field"], { label: string; answer: string }> = {
  email: { label: "Email", answer: "amy@example.com" },
  phone: { label: "手機號碼", answer: "0912-345-678" },
  text: { label: "其他答案", answer: "粉絲的答案" },
};
const CHECK = { is_follower: "已追蹤帳號", has_tag: "有標籤", has_email: "留過 Email", has_phone: "留過手機" } as const;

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
  /** 目前走的是哪一條路 */
  const [chosen, setChosen] = useState<Chosen>({});
  const steps = walk(nodes, chosen);
  const lost = useMemo(() => unreachable(nodes), [nodes]);
  const list = useRef<HTMLDivElement>(null);
  /** 刪掉東西之前的樣子，按「復原」就回去 */
  const [before, setBefore] = useState<FlowNode[] | null>(null);
  const undo = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (before) undo.current?.focus({ preventScroll: true });
  }, [before]);
  const numberOf = (id: string) => nodes.findIndex((n) => n.id === id) + 1;

  const change = (next: FlowNode[]) => {
    setNodes(next);
    setDirty(true);
    setFeedback(null);
    setBefore(null);
  };
  /** 刪掉的東西救得回來；焦點放在「復原」，連按也不會再刪到別的 */
  const drop = (next: FlowNode[], text: string) => {
    change(next);
    setFeedback({ tone: "info", text });
    setBefore(nodes);
  };
  const update = (id: string, patch: (node: FlowNode) => FlowNode) => change(nodes.map((n) => (n.id === id ? patch(n) : n)));

  const go = (id: string, way: Way) => setChosen((now) => ({ ...now, [id]: way }));

  /** 新的一步放在這條路上，並把焦點帶過去 */
  const add = (after: { id: string; way: Way } | null, type: FlowNode["type"], base = nodes) => {
    if (base.length >= FLOW_LIMITS.nodes) return setFeedback({ tone: "error", text: `一個流程最多 ${FLOW_LIMITS.nodes} 個步驟。` });
    const created = blankNode(type);
    change(insertStep(base, after, created));
    if (after) go(after.id, after.way);
    requestAnimationFrame(() => show(created.id));
  };
  const show = (id: string) => {
    const step = list.current?.querySelector<HTMLElement>(`[data-step="${id}"]`);
    step?.scrollIntoView({ block: "center" });
    (step?.querySelector<HTMLElement>("textarea, input") ?? step?.querySelector<HTMLElement>("button:not(.canvas-remove)"))?.focus({ preventScroll: true });
  };

  const remove = (id: string) => {
    const rest = removeStep(nodes, id);
    const options = (all: FlowNode[]) => all.reduce((sum, n) => sum + (n.id !== id && n.type === "message" ? n.buttons.length + n.quickReplies.length : 0), 0);
    const gone = options(nodes) - options(rest);
    drop(rest, `已刪除第 ${numberOf(id)} 步${gone > 0 ? `，接到它的 ${gone} 個選項也一起移除了` : ""}。`);
  };

  /** 接到哪裡：插進新的一步、跳到寫好的某一步，或到這裡結束 */
  const picker = (label: string, id: string, way: Way, shown: string) => {
    const node = nodes.find((n) => n.id === id)!;
    const target = targetOf(node, way);
    return (
      <Slot
        label={label}
        value={target ?? "end"}
        text={shown}
        options={[
          ...(Object.keys(TYPE_LABEL) as FlowNode["type"][]).map((type) => ({ value: `new:${type}`, label: `＋ ${TYPE_LABEL[type]}` })),
          ...nodes.filter((n) => n.id !== id || way[0] === "b" || way[0] === "q").map((n) => ({ value: n.id, label: n.id === id ? "回到這一步" : `接到第 ${numberOf(n.id)} 步：${summary(n)}` })),
          ...(way[0] === "b" || way[0] === "q" ? [] : [{ value: "end", label: "到這裡結束" }]),
        ]}
        onPick={(value) => {
          if (value.startsWith("new:")) return add({ id, way }, value.slice(4) as FlowNode["type"]);
          update(id, (n) => withTarget(n, way, value === "end" ? null : value));
          go(id, way);
        }}
      />
    );
  };

  const save = () => {
    const parsed = flowDefinitionSchema.safeParse(definition);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const index = issue.path[0] === "nodes" && typeof issue.path[1] === "number" ? issue.path[1] : null;
      setFeedback({ tone: "error", text: index !== null ? `第 ${index + 1} 步：${issue.message}` : issue.message });
      const id = index !== null && nodes[index].id;
      if (id) {
        setChosen((now) => ({ ...now, ...pathTo(nodes, id) }));
        requestAnimationFrame(() => show(id));
      }
      return;
    }
    startTransition(async () => {
      const result = await saveFlowAction(flowId, name, parsed.data);
      if (result.error) setFeedback({ tone: "error", text: result.error });
      else {
        setDirty(false);
        setBefore(null);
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

  const patch = <T extends FlowNode>(node: T, next: Partial<T>) => update(node.id, (n) => ({ ...n, ...next }) as FlowNode);

  /** 一個選項：文字直接改，旁邊決定點了去哪裡，按「走這裡」下面就接到那條路 */
  const choice = (node: MessageNode, way: Way | null, current: Way | null, name: string, title: string, onTitle: (title: string) => void, onRemove: () => void, extra: ReactNode) => (
    <div key={name} className="flow-choice" data-on={way !== null && way === current ? "" : undefined}>
      <div className="flex items-center gap-1">
        <input aria-label={`${name}的文字`} className="flow-title" maxLength={FLOW_LIMITS.title} value={title} placeholder={`${name}的文字`} onChange={(e) => onTitle(e.target.value)} />
        <button type="button" className="canvas-remove" aria-label={`移除${name}`} onClick={onRemove}>
          ×
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {extra}
        {way ? (
          <button type="button" className="flow-go" aria-pressed={way === current} aria-label={`走這裡：${title || name}`} onClick={() => go(node.id, way)}>
            走這裡
          </button>
        ) : null}
      </div>
    </div>
  );

  const renderMessage = (node: MessageNode, current: Way | null) => {
    const dropChoice = (next: MessageNode, title: string) => drop(nodes.map((n) => (n.id === node.id ? next : n)), `已移除${title ? `「${title}」` : "選項"}。`);
    const setButton = (index: number, button: MessageNode["buttons"][number]) => patch(node, { buttons: node.buttons.map((b, i) => (i === index ? button : b)) });
    return (
      <>
        <BubbleText label="訊息內容" names max={FLOW_LIMITS.text} value={node.text} placeholder="打一句話…" onChange={(text) => patch(node, { text })} />
        {node.buttons.length > 0 && node.text.length > 80 ? <p className="chat-note">有按鈕的訊息超過 80 字時，Instagram 上按鈕可能改用文字選項顯示。</p> : null}
        {node.buttons.map((button, index) => {
          const way: Way = `b${index}`;
          return choice(
            node,
            button.type === "postback" ? way : null,
            current,
            `按鈕 ${index + 1}`,
            button.title,
            (title) => setButton(index, { ...button, title }),
            () => dropChoice({ ...node, buttons: node.buttons.filter((_, i) => i !== index) }, button.title),
            button.type === "url" ? (
              <>
                <input
                  id={`${node.id}-url-${index}`}
                  aria-label={`按鈕 ${index + 1} 的網址`}
                  type="url"
                  inputMode="url"
                  className="field min-w-0 flex-1 basis-40"
                  maxLength={500}
                  placeholder="https://"
                  value={button.url}
                  onChange={(e) => setButton(index, { ...button, url: e.target.value })}
                />
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => add({ id: node.id, way }, "message", nodes.map((n) => (n.id === node.id ? { ...node, buttons: node.buttons.map((b, i) => (i === index ? { type: "postback", title: b.title, next: node.id } : b)) } : n)))}>
                  改成接著聊
                </button>
              </>
            ) : (
              <>
                <span className="canvas-chip">{picker(`按鈕 ${index + 1} 點了之後`, node.id, way, `第 ${numberOf(button.next)} 步`)}</span>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => {
                    setButton(index, { type: "url", title: button.title, url: "https://" });
                    requestAnimationFrame(() => document.getElementById(`${node.id}-url-${index}`)?.focus());
                  }}
                >
                  改成開網址
                </button>
              </>
            ),
          );
        })}
        {node.quickReplies.map((reply, index) =>
          choice(
            node,
            `q${index}`,
            current,
            `快速回覆 ${index + 1}`,
            reply.title,
            (title) => patch(node, { quickReplies: node.quickReplies.map((q, i) => (i === index ? { ...q, title } : q)) }),
            () => dropChoice({ ...node, quickReplies: node.quickReplies.filter((_, i) => i !== index) }, reply.title),
            <span className="canvas-chip">{picker(`快速回覆 ${index + 1} 點了之後`, node.id, `q${index}`, `第 ${numberOf(reply.next)} 步`)}</span>,
          ),
        )}
        <div className="flex flex-wrap justify-end gap-x-1">
          {node.buttons.length < FLOW_LIMITS.buttons ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => patch(node, { buttons: [...node.buttons, { type: "url", title: "", url: "https://" }] })}>
              ＋ 按鈕
            </button>
          ) : null}
          {node.quickReplies.length < FLOW_LIMITS.quickReplies ? (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => add({ id: node.id, way: `q${node.quickReplies.length}` }, "message", nodes.map((n) => (n.id === node.id ? { ...node, quickReplies: [...node.quickReplies, { title: "", next: node.id }] } : n)))}
            >
              ＋ 快速回覆
            </button>
          ) : null}
          {hasChoices(node) ? (
            <button type="button" className="flow-go" aria-pressed={current === "next"} onClick={() => go(node.id, "next")}>
              粉絲自己打字
            </button>
          ) : null}
        </div>
      </>
    );
  };

  const renderBody = (node: FlowNode, current: Way | null) => {
    switch (node.type) {
      case "message":
        return renderMessage(node, current);
      case "collect":
        return (
          <>
            <BubbleText label="怎麼問粉絲" names max={FLOW_LIMITS.text} value={node.prompt} placeholder="怎麼問粉絲…" onChange={(prompt) => patch(node, { prompt })} />
            <div className="flex max-w-full flex-wrap items-center justify-end gap-2">
              <span className="chat-note">存成</span>
              <span className="canvas-chip">
                <Slot
                  label="要收集的資料"
                  value={node.field}
                  text={FIELD[node.field].label}
                  options={(Object.keys(FIELD) as CollectNode["field"][]).map((field) => ({ value: field, label: FIELD[field].label }))}
                  onPick={(field) => patch(node, { field: field as CollectNode["field"] })}
                />
              </span>
              {node.field === "text" ? (
                <input aria-label="存到粉絲的哪個欄位" className="field !w-36" maxLength={30} value={node.saveAs} placeholder="欄位，例如尺寸" onChange={(e) => patch(node, { saveAs: e.target.value })} />
              ) : null}
            </div>
            {node.field === "text" ? null : (
              <>
                <p className="chat-note">格式不對時這樣說，連續 3 次就結束</p>
                <BubbleText label="格式不對時怎麼說" tone="comment" max={FLOW_LIMITS.text} value={node.retry} onChange={(retry) => patch(node, { retry })} />
              </>
            )}
          </>
        );
      case "condition":
        return (
          <div className="flow-aside">
            <p className="flex flex-wrap items-center gap-2">
              粉絲
              <span className="canvas-chip">
                <Slot
                  label="判斷什麼"
                  value={node.check.kind}
                  text={CHECK[node.check.kind]}
                  options={Object.entries(CHECK).map(([value, label]) => ({ value, label }))}
                  onPick={(kind) => patch(node, { check: kind === "has_tag" ? { kind, tag: "" } : ({ kind } as typeof node.check) })}
                />
              </span>
              {node.check.kind === "has_tag" ? <input aria-label="標籤名稱" className="field !w-36" maxLength={FLOW_LIMITS.tag} value={node.check.tag} placeholder="標籤名稱" onChange={(e) => patch(node, { check: { kind: "has_tag", tag: e.target.value } })} /> : null}
              嗎？
            </p>
            <div className="flex gap-2">
              {(["yes", "no"] as const).map((way) => (
                <button key={way} type="button" className="flow-go" aria-pressed={current === way} onClick={() => go(node.id, way)}>
                  {way === "yes" ? "是" : "否"}
                </button>
              ))}
            </div>
            {node.check.kind === "is_follower" ? <p className="chat-note">Instagram 要粉絲傳過訊息或點過按鈕才查得到，請放在按鈕之後。Facebook 粉專查不到，一律當作「是」。</p> : null}
          </div>
        );
      case "tag":
        return (
          <div className="flow-aside">
            <TagInput label="貼上標籤" value={node.add} max={10} maxLength={FLOW_LIMITS.tag} placeholder="例如 已領取" onChange={(next) => patch(node, { add: next })} />
            <TagInput label="拿掉標籤" value={node.remove} max={10} maxLength={FLOW_LIMITS.tag} onChange={(next) => patch(node, { remove: next })} />
          </div>
        );
      case "handoff":
        return (
          <>
            <BubbleText label="先跟粉絲說什麼（可留空）" max={FLOW_LIMITS.text} value={node.text} placeholder="不說話，直接交給真人" onChange={(text) => patch(node, { text })} />
            <p className="chat-note">之後不再自動回覆，會出現在收件匣的「等真人回覆」。</p>
          </>
        );
    }
  };

  /** 粉絲走這條路時說了什麼 */
  const said = (node: FlowNode, way: Way | null): string | null => {
    if (node.type === "collect") return FIELD[node.field].answer;
    if (node.type !== "message" || !way || !hasChoices(node)) return null;
    if (way === "next") return "（自己打的字）";
    const item = way[0] === "b" ? node.buttons[Number(way.slice(1))] : node.quickReplies[Number(way.slice(1))];
    return item.title || "（還沒寫字的選項）";
  };

  /** 對話裡的一步，after 是下面那顆接續按鈕上的字 */
  const renderStep = (node: FlowNode, way: Way | null, after: string) => {
    const fan = said(node, way);
    const number = numberOf(node.id);
    return (
      <li key={node.id} data-step={node.id} className="space-y-[1.1rem]">
        <div className="chat-turn" role="group" aria-label={`第 ${number} 步：${TYPE_LABEL[node.type]}`}>
          <div className="flex w-full items-center justify-between">
            <span className="chat-note">第 {number} 步</span>
            <button type="button" className="canvas-remove" aria-label={`刪除第 ${number} 步`} onClick={() => remove(node.id)}>
              ×
            </button>
          </div>
          {renderBody(node, way)}
        </div>
        {fan ? (
          <div className="chat-turn" data-from="fan">
            <div className="bubble bubble-in">{fan}</div>
          </div>
        ) : null}
        {way ? <div className="flow-link">{picker(`第 ${number} 步之後`, node.id, way, after)}</div> : null}
      </li>
    );
  };

  return (
    <div>
      <div className="mb-5 max-w-[30rem]">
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
        <div className="notice notice-warn mb-5 max-w-[30rem]">
          <ul className="space-y-1">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div ref={list}>
        <ol className="chat-edit" aria-label="對話">
          {nodes.length === 0 ? (
            <li className="flex flex-wrap gap-2">
              {(Object.keys(TYPE_LABEL) as FlowNode["type"][]).map((type) => (
                <button key={type} type="button" className="btn" onClick={() => add(null, type)}>
                  ＋ {TYPE_LABEL[type]}
                </button>
              ))}
            </li>
          ) : (
            <li className="flow-link">
              <Slot
                label="最前面加一步"
                value=""
                text="＋"
                options={(Object.keys(TYPE_LABEL) as FlowNode["type"][]).map((type) => ({ value: type, label: `＋ ${TYPE_LABEL[type]}` }))}
                onPick={(type) => add(null, type as FlowNode["type"])}
              />
            </li>
          )}
          {steps.map(({ node, way, target }, index) => renderStep(node, way, index < steps.length - 1 ? "＋" : target ? `回到第 ${numberOf(target)} 步` : "＋ 接下來"))}
        </ol>
        {lost.length > 0 ? (
          <section aria-labelledby="lost-title" className="mt-8">
            <h2 id="lost-title" className="section-title mb-3">
              沒接到的步驟
            </h2>
            <ol className="chat-edit" aria-labelledby="lost-title">
              {lost.map((node) => {
                const way = wayFor(node, chosen);
                const target = way && targetOf(node, way);
                return renderStep(node, way, target ? `接到第 ${numberOf(target)} 步` : "＋ 接下來");
              })}
            </ol>
          </section>
        ) : null}
      </div>

      <div className="save-bar">
        {feedback ? (
          <div className={`notice flex basis-full items-center justify-between gap-3 ${feedback.tone === "error" ? "notice-error" : "notice-info"}`}>
            <p role={feedback.tone === "error" ? "alert" : "status"} className="min-w-0">
              {feedback.text}
            </p>
            {before ? (
              <button
                ref={undo}
                type="button"
                className="btn btn-sm shrink-0"
                onClick={() => {
                  change(before);
                  requestAnimationFrame(() => list.current?.querySelector<HTMLElement>("textarea, input")?.focus({ preventScroll: true }));
                }}
              >
                復原
              </button>
            ) : null}
          </div>
        ) : null}
        {dirty ? <span className="muted text-[0.86rem]">還沒儲存</span> : null}
        <Link href="/app/simulator" className="btn">
          試跑
        </Link>
        <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>
          {pending ? "處理中…" : "儲存流程"}
        </button>
      </div>
      <p className="faint mt-3 text-[0.84rem]">
        {usedBy.campaigns + usedBy.dmRules === 0 ? "還沒有留言回覆或私訊規則用到它。" : `有 ${usedBy.campaigns} 組留言回覆、${usedBy.dmRules} 條私訊規則在用，儲存後馬上生效。`}
      </p>
      <button type="button" className="btn btn-ghost btn-sm btn-danger mt-2" disabled={pending} onClick={removeFlow}>
        刪除流程
      </button>
    </div>
  );
}
