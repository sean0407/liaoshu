"use client";

import { useId, useRef, useState, useTransition } from "react";
import { tryAiAction, type TryResult } from "@/app/actions/ai";
import { deleteAnswerAction, saveAiSettingsAction } from "@/app/actions/channels";
import type { ActionState } from "@/app/actions/types";
import { t } from "@/i18n/app";
import { BubbleText } from "./chat-edit";
import { channelOptionLabel } from "./dm-forms";
import { ActionButton, ActionMessage } from "./form-bits";
import { Slot } from "./slot";
import { TagInput } from "./tag-input";

const text = t.ai;
const MODES = ["off", "draft", "auto"] as const;
type Mode = (typeof MODES)[number];

type Answer = { id: string; question: string; answer: string };
export type AiChannel = {
  id: string;
  name: string;
  platform: string;
  mode: string;
  ai_enabled: boolean;
  ai_auto: boolean;
  ai_persona: string;
  ai_knowledge: string;
  ai_handoff_keywords: string[];
  answers: Answer[];
};

/** 每個帳號一份 AI 設定，一次看一個。換帳號時打到一半的字留著。 */
export function AiPanels({ channels, paused = false }: { channels: AiChannel[]; paused?: boolean }) {
  const [chosen, setChosen] = useState(channels[0].id);
  const current = channels.some((c) => c.id === chosen) ? chosen : channels[0].id;
  const picker = channels.length > 1 ? <Slot label={text.account} value={current} text={channels.find((c) => c.id === current)!.name} options={channels.map((c) => ({ value: c.id, label: channelOptionLabel(c) }))} onPick={setChosen} /> : null;
  return (
    <>
      {picker ? <p className="sentence-sm mb-4">{picker}</p> : null}
      {channels.map((channel) => (
        <div key={channel.id} hidden={channel.id !== current}>
          <AiPanel channel={channel} paused={paused} />
        </div>
      ))}
    </>
  );
}

function AiPanel({ channel, paused }: { channel: AiChannel; paused: boolean }) {
  const [saved, setSaved] = useState(() => ({
    mode: (!channel.ai_enabled ? "off" : channel.ai_auto ? "auto" : "draft") as Mode,
    persona: channel.ai_persona,
    knowledge: channel.ai_knowledge,
    handoff: channel.ai_handoff_keywords,
  }));
  const [draft, setDraft] = useState(saved);
  const [state, setState] = useState<ActionState>({});
  const [pending, startTransition] = useTransition();
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const id = (field: string) => `ai-${channel.id}-${field}`;
  const set = (patch: Partial<typeof draft>) => {
    setState({});
    setDraft((d) => ({ ...d, ...patch }));
  };

  async function store(next: typeof draft) {
    const data = new FormData();
    for (const [name, value] of Object.entries({ ...next, handoff: next.handoff.join("\n"), channelId: channel.id })) data.set(name, value);
    const result = await saveAiSettingsAction({}, data).catch(() => ({ ok: false, error: "沒有儲存成功，請再按一次。" }));
    // 只把送出的那一份記成已儲存，等待期間又打的字留著
    if (result.ok) setSaved(next);
    return result;
  }

  /** 把問答加進商家資料並存檔，AI 下次就會照這樣答。只存這一項，其他還沒儲存的修改（例如改成自動回）留給商家自己按儲存 */
  async function learn(question: string, answer: string): Promise<string | null> {
    const line = `問：${question}\n答：${answer}`;
    const add = (knowledge: string) => (knowledge.trim() ? `${knowledge.trimEnd()}\n\n${line}` : line);
    const next = { ...saved, knowledge: add(saved.knowledge) };
    if (Math.max(next.knowledge.length, add(draft.knowledge).length) > 20_000) return text.try.full;
    const result = await store(next);
    if (!result.ok) return result.error ?? text.try.failed;
    setDraft((d) => ({ ...d, knowledge: add(d.knowledge) }));
    return null;
  }

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:gap-12">
      <TryOut settings={paused ? { ...draft, mode: "off" } : draft} channelId={channel.id} onLearn={learn} />
      <div className="min-w-0 max-w-xl space-y-5">
        <fieldset>
          <legend className="label">{text.modeLabel}</legend>
          <div className="space-y-1">
            {MODES.map((mode) => (
              <label key={mode} className="flex items-start gap-2 py-1.5">
                <input type="radio" name={id("mode")} className="mt-1" checked={draft.mode === mode} onChange={() => set({ mode })} />
                <span className="min-w-0">
                  {text.modes[mode][0]}
                  {draft.mode === mode ? <span className="muted block text-[0.86rem]">{text.modes[mode][1]}</span> : null}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <label className="label" htmlFor={id("knowledge")}>
            {text.knowledge}
          </label>
          <textarea id={id("knowledge")} rows={7} maxLength={20_000} className="field" value={draft.knowledge} placeholder={text.knowledgePlaceholder} aria-describedby={id("knowledge-hint")} onChange={(e) => set({ knowledge: e.target.value })} />
          <p id={id("knowledge-hint")} className="hint">
            {text.knowledgeHint}
          </p>
        </div>
        <details className="more">
          <summary>{text.more}</summary>
          <div className="mt-4 space-y-4">
            <div>
              <label className="label" htmlFor={id("persona")}>
                {text.persona}
              </label>
              <textarea id={id("persona")} rows={3} maxLength={2000} className="field" value={draft.persona} placeholder={text.personaPlaceholder} onChange={(e) => set({ persona: e.target.value })} />
            </div>
            <TagInput label={text.handoff} max={20} value={draft.handoff} onChange={(handoff) => set({ handoff })} placeholder="例如 團購、包場" hint={text.handoffHint} />
          </div>
        </details>
        {channel.answers.length > 0 ? (
          <details className="more">
            <summary>{text.learnedTitle(channel.answers.length)}</summary>
            <p className="hint">{text.learnedHint}</p>
            <ul className="divide-line-soft divide-y">
              {channel.answers.map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-4 py-3">
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <p className="muted text-[0.86rem]">{item.question}</p>
                    <p className="whitespace-pre-line">{item.answer}</p>
                  </div>
                  <ActionButton action={deleteAnswerAction.bind(null, item.id)} confirm={text.learnedConfirm}>
                    {text.learnedDelete}
                  </ActionButton>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-primary" disabled={pending} aria-label={`${text.save}：${channel.name}`} onClick={() => startTransition(async () => setState(await store(draft)))}>
            {pending ? "處理中…" : text.save}
          </button>
          {dirty ? <span className="muted text-[0.86rem]">{text.unsaved}</span> : null}
        </div>
        <ActionMessage state={state} />
      </div>
    </div>
  );
}

/** 問一句，馬上看到 AI 會怎麼回、會不會直接送出；答得不好就改成自己的說法 */
function TryOut({ channelId, settings, onLearn }: { channelId: string; settings: { mode: Mode; persona: string; knowledge: string; handoff: string[] }; onLearn: (question: string, answer: string) => Promise<string | null> }) {
  const words = text.try;
  const [question, setQuestion] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const [result, setResult] = useState<TryResult | null>(null);
  const [fix, setFix] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; message: string } | null>(null);
  const [asking, startAsking] = useTransition();
  const [learning, startLearning] = useTransition();
  const field = useRef<HTMLInputElement>(null);
  const id = useId();

  function ask() {
    const next = question.trim() || asked;
    if (!next || asking) return;
    setAsked(next);
    setQuestion("");
    setResult(null);
    setFix(null);
    setNote(null);
    startAsking(async () => setResult(await tryAiAction({ channelId, question: next, persona: settings.persona, knowledge: settings.knowledge, handoff: settings.handoff }).catch(() => ({ error: words.failed }))));
  }

  const verdict = result && "verdict" in result ? result.verdict : null;
  const explain = verdict === "auto" ? words[settings.mode === "auto" ? "auto" : settings.mode === "draft" ? "autoDraft" : "autoOff"] : verdict ? words[settings.mode === "off" ? "noAi" : verdict] : null;

  return (
    <div className="min-w-0">
      <div className={asked ? "chat-edit mb-4" : undefined} aria-live="polite">
        {asked ? (
          <div className="chat-turn" data-from="fan">
            <div className="bubble bubble-in">{asked}</div>
          </div>
        ) : null}
        {asking ? <p className="chat-note text-right">{words.thinking}</p> : null}
        {result ? (
          <div className="chat-turn">
            {"error" in result ? <p className="notice notice-warn">{result.error}</p> : null}
            {fix !== null ? (
              <>
                <BubbleText label={words.fixLabel} max={300} value={fix} onChange={setFix} />
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => setFix(null)}>
                    {words.cancel}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={learning || !fix.trim()}
                    onClick={() =>
                      startLearning(async () => {
                        const problem = await onLearn(asked!, fix.trim());
                        setNote(problem ? { ok: false, message: problem } : { ok: true, message: words.learned });
                        if (problem) return;
                        setFix(null);
                        setResult(null);
                        setQuestion(asked!);
                        field.current?.focus();
                      })
                    }
                  >
                    {words.keep}
                  </button>
                </div>
              </>
            ) : "answer" in result && result.answer ? (
              <div className="bubble bubble-out whitespace-pre-line">{result.answer}</div>
            ) : null}
            {explain && fix === null ? <p className="chat-note text-right">{explain}</p> : null}
            {"answer" in result && result.answer && fix === null ? (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setFix(result.answer)}>
                {words.fix}
              </button>
            ) : null}
          </div>
        ) : null}
        {note ? <p className={`notice ${note.ok ? "notice-info" : "notice-error"}`}>{note.message}</p> : null}
      </div>
      <label className="label" htmlFor={id}>
        {words.label}
      </label>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          ask();
        }}
      >
        <input ref={field} id={id} className="field min-w-0 flex-1" maxLength={300} value={question} placeholder={asked ? "" : words.placeholder} onChange={(event) => setQuestion(event.target.value)} />
        <button type="submit" className="btn shrink-0" disabled={asking || (!question.trim() && !asked)}>
          {words.send}
        </button>
      </form>
    </div>
  );
}
