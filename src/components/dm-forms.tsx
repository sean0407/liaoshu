"use client";

import { startTransition, useActionState, useEffect, useRef, type FormEvent } from "react";
import { saveAiSettingsAction } from "@/app/actions/channels";
import { createDmRuleAction } from "@/app/actions/dm";
import type { ActionState } from "@/app/actions/types";
import { t } from "@/i18n/app";
import { ActionMessage } from "./form-bits";
import { platformLabel } from "./page";
import { useReady } from "@/lib/use-ready";

const initial: ActionState = {};

type FormAction = (prev: ActionState, formData: FormData) => Promise<ActionState>;

/**
 * 用 onSubmit 送出，而不是 <form action>：<form action> 在動作結束後會把欄位還原成預設值，
 * 儲存失敗時使用者剛打的內容（例如一大段商家知識）會不見。這個寫法失敗時欄位維持原樣。
 */
function useKeepInputForm(serverAction: FormAction) {
  const [state, dispatch, pending] = useActionState(serverAction, initial);
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => dispatch(data));
  };
  return { state, pending, onSubmit };
}

type ChannelOption = { id: string; name: string; platform: string; mode: string };

function channelOptionLabel(channel: ChannelOption): string {
  return `${channel.name}（${platformLabel(channel.platform)}${channel.mode === "simulated" ? "・模擬" : ""}）`;
}

export function DmRuleForm({ channels, flows }: { channels: ChannelOption[]; flows: { id: string; name: string }[] }) {
  const ready = useReady();
  const { state, pending, onSubmit } = useKeepInputForm(createDmRuleAction);
  const formRef = useRef<HTMLFormElement>(null);

  // 新增成功後清空表單，方便接著加下一條；失敗時保留已填的內容。
  useEffect(() => {
    if (state.ok) formRef.current?.reset();
  }, [state]);

  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="rule-name">
            規則名稱
          </label>
          <input id="rule-name" name="name" required maxLength={120} placeholder="例如：詢問運費" className="field" />
        </div>
        <div>
          <label className="label" htmlFor="rule-channel">
            社群帳號
          </label>
          <select id="rule-channel" name="channelId" required className="field" defaultValue={channels[0]?.id}>
            {channels.map((channel) => (
              <option key={channel.id} value={channel.id}>
                {channelOptionLabel(channel)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="rule-keywords">
            關鍵字
          </label>
          <textarea
            id="rule-keywords"
            name="keywords"
            required
            rows={3}
            maxLength={2000}
            placeholder={"運費\n免運\n怎麼寄"}
            className="field"
            aria-describedby="rule-keywords-hint"
          />
          <p id="rule-keywords-hint" className="hint">
            一行一個，或用逗號分隔。每個關鍵字最多 50 字，一條規則最多 50 個。大小寫、全形半形視為相同。
          </p>
        </div>
        <div className="space-y-4">
          <div>
            <label className="label" htmlFor="rule-match">
              比對方式
            </label>
            <select id="rule-match" name="matchMode" className="field" defaultValue="contains_any" aria-describedby="rule-match-hint">
              <option value="contains_any">包含任一關鍵字</option>
              <option value="exact">完全相符</option>
            </select>
            <p id="rule-match-hint" className="hint">
              「完全相符」是整則私訊剛好等於某個關鍵字，多一個字就不算。
            </p>
          </div>
          <div>
            <label className="label" htmlFor="rule-flow">
              要執行的流程
            </label>
            <select id="rule-flow" name="flowId" required className="field" defaultValue={flows[0]?.id}>
              {flows.map((flow) => (
                <option key={flow.id} value={flow.id}>
                  {flow.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn btn-primary" disabled={pending || !ready}>
          {pending ? "處理中…" : "新增規則"}
        </button>
      </div>
      <ActionMessage state={state} />
    </form>
  );
}

export type AiChannel = {
  id: string;
  name: string;
  ai_enabled: boolean;
  ai_auto: boolean;
  ai_persona: string;
  ai_knowledge: string;
  ai_handoff_keywords: string[];
};

export function AiSettingsForm({ channel }: { channel: AiChannel }) {
  const ready = useReady();
  const { state, pending, onSubmit } = useKeepInputForm(saveAiSettingsAction);
  const id = (field: string) => `ai-${channel.id}-${field}`;

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <input type="hidden" name="channelId" value={channel.id} />

      <fieldset>
        <legend className="label">{t.ai.modeLabel}</legend>
        <div className="space-y-2">
          {(["off", "draft", "auto"] as const).map((mode) => (
            <label key={mode} className="flex items-start gap-2">
              <input type="radio" name="mode" value={mode} className="mt-1" defaultChecked={mode === (!channel.ai_enabled ? "off" : channel.ai_auto ? "auto" : "draft")} />
              <span className="min-w-0">
                {t.ai.modes[mode][0]}
                <span className="muted block text-[0.84rem]">{t.ai.modes[mode][1]}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <label className="label" htmlFor={id("knowledge")}>
          商家資料
        </label>
        <textarea
          id={id("knowledge")}
          name="knowledge"
          rows={8}
          maxLength={20000}
          defaultValue={channel.ai_knowledge}
          placeholder={"營業時間：週一到週五 10:00–18:00\n運費：滿 1,000 元免運，未滿收 80 元\n退換貨：收到商品 7 天內可退換，請保留完整包裝\n常見問題：……"}
          className="field"
          aria-describedby={id("knowledge-hint")}
        />
        <p id={id("knowledge-hint")} className="hint">
          AI 只會用這裡寫的內容回答，寫得越完整，能自己答的問題越多。可以放營業時間、運費、付款方式、退換貨規定、常見問題。最多 20,000 字。
        </p>
      </div>

      <div>
        <label className="label" htmlFor={id("persona")}>
          品牌語氣
        </label>
        <textarea
          id={id("persona")}
          name="persona"
          rows={3}
          maxLength={2000}
          defaultValue={channel.ai_persona}
          placeholder="例如：像熟客在聊天，親切、簡短，稱呼粉絲「你」，不用太多驚嘆號。"
          className="field"
          aria-describedby={id("persona-hint")}
        />
        <p id={id("persona-hint")} className="hint">
          想要 AI 用什麼口吻說話。沒填的話會用親切、簡潔、有禮貌的語氣。最多 2,000 字。
        </p>
      </div>

      <div>
        <label className="label" htmlFor={id("handoff")}>
          轉真人關鍵字
        </label>
        <textarea
          id={id("handoff")}
          name="handoff"
          rows={2}
          maxLength={1000}
          defaultValue={channel.ai_handoff_keywords.join("\n")}
          placeholder={"團購\n包場"}
          className="field"
          aria-describedby={id("handoff-hint")}
        />
        <p id={id("handoff-hint")} className="hint">
          一行一個，或用逗號分隔，最多 20 個。粉絲的私訊包含這些字時，AI 不回答，直接告訴粉絲已通知真人，並標記為「等真人回覆」。粉絲說要找真人時一定會轉，不用自己填。
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn btn-primary" disabled={pending || !ready} aria-label={`儲存 AI 設定：${channel.name}`}>
          {pending ? "處理中…" : "儲存 AI 設定"}
        </button>
      </div>
      <ActionMessage state={state} />
    </form>
  );
}
