"use client";

import { useState, useTransition } from "react";
import { createDmRuleAction } from "@/app/actions/dm";
import type { ActionState } from "@/app/actions/types";
import { ActionMessage } from "./form-bits";
import { platformLabel } from "./page";
import { Slot } from "./slot";
import { TagInput } from "./tag-input";

type ChannelOption = { id: string; name: string; platform: string; mode: string };

export const channelOptionLabel = (channel: ChannelOption): string => `${channel.name}（${platformLabel(channel.platform)}${channel.mode === "simulated" ? "・模擬" : ""}）`;

const MATCH = { contains_any: "提到", exact: "剛好只說" } as const;

/** 新增一條私訊規則：粉絲說什麼，就執行哪個流程 */
export function DmRuleForm({ channels, flows }: { channels: ChannelOption[]; flows: { id: string; name: string }[] }) {
  const [channelId, setChannelId] = useState(channels[0]?.id);
  const [flowId, setFlowId] = useState(flows[0]?.id);
  const [matchMode, setMatchMode] = useState<keyof typeof MATCH>("contains_any");
  const [keywords, setKeywords] = useState<string[]>([]);
  const [state, setState] = useState<ActionState>({});
  const [pending, startTransition] = useTransition();
  // 選好的帳號或流程被刪掉了，就用第一個
  const channel = channels.find((c) => c.id === channelId) ?? channels[0];
  const flow = flows.find((f) => f.id === flowId) ?? flows[0];

  const save = () =>
    startTransition(async () => {
      const data = new FormData();
      const fields = { channelId: channel.id, flowId: flow.id, matchMode, keywords: keywords.join("\n"), name: keywords.slice(0, 3).join("、").slice(0, 120) || "私訊規則" };
      for (const [name, value] of Object.entries(fields)) data.set(name, value);
      const result = await createDmRuleAction({}, data).catch(() => ({ ok: false, error: "沒有新增成功，請再按一次。" }));
      setState(result);
      if (result.ok) setKeywords([]);
    });

  return (
    <div>
      <p className="sentence-sm">
        粉絲私訊
        <Slot label="社群帳號" value={channel.id} text={channel.name} options={channels.map((c) => ({ value: c.id, label: channelOptionLabel(c) }))} onPick={setChannelId} />
        時，
        <Slot
          label="比對方式"
          value={matchMode}
          text={MATCH[matchMode]}
          options={[
            { value: "contains_any", label: "提到其中一個字就算" },
            { value: "exact", label: "剛好只說這幾個字，多一個字就不算" },
          ]}
          onPick={(mode) => setMatchMode(mode as keyof typeof MATCH)}
        />
      </p>
      <div className="chat-edit mt-4">
        <div className="chat-turn" data-from="fan">
          <div className="bubble bubble-in w-[85%]">
            <TagInput bare label="關鍵字" variant="keyword" value={keywords} onChange={(next) => (setKeywords(next), setState({}))} placeholder="例如 運費、免運" />
          </div>
        </div>
      </div>
      <p className="sentence-sm mt-4">
        就執行
        <Slot label="要執行的流程" value={flow.id} text={flow.name} options={flows.map((f) => ({ value: f.id, label: f.name }))} onPick={setFlowId} />
      </p>
      <button type="button" className="btn btn-primary mt-4 mb-2" disabled={pending} onClick={save}>
        {pending ? "處理中…" : "新增規則"}
      </button>
      <ActionMessage state={state} />
    </div>
  );
}
