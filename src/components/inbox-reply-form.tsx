"use client";

import { useRouter } from "next/navigation";
import { useActionState, useId, useState } from "react";
import { discardDraftAction, sendAgentReplyAction } from "@/app/actions/contacts";
import type { ActionState } from "@/app/actions/types";
import { t } from "@/i18n/app";
import type { DraftReason, SensitiveTopic } from "@/lib/ai/guard";
import { ActionButton, ActionMessage, SubmitButton } from "./form-bits";

const initial: ActionState = {};
const MAX_LENGTH = 300;
const text = t.inbox;

export type Draft = { id: string; body: string; question: string; reason: DraftReason; topic: SensitiveTopic | null };

/** Threads：公開回覆粉絲的哪一則，還有可以附上的活動 */
export type PublicReply = { targets: { id: string; body: string }[]; pages: { title: string; url: string }[] };

/**
 * 收件匣的真人回覆表單。有 AI 草稿時直接填好，可以馬上送出、改過再送，或不用這則。
 * blockedReason 有值代表現在不能回覆（例如超過 24 小時），輸入框會停用並顯示原因；
 * rule 是表單下方那一行規則說明。
 */
export function InboxReplyForm({ contactId, rule, blockedReason, draft, open }: { contactId: string; rule: string; blockedReason?: string | null; draft?: Draft | null; open?: PublicReply }) {
  const router = useRouter();
  const id = useId();
  const [value, setValue] = useState(draft?.body ?? "");
  // 草稿換新時載入新的內容，不用這則時清空；剛送出的結果說明繼續留著
  const [draftId, setDraftId] = useState(draft?.id);
  if (draftId !== draft?.id) {
    setDraftId(draft?.id);
    setValue(draft?.body ?? "");
  }
  const [state, action] = useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await sendAgentReplyAction(prev, formData);
    if (result.ok) setValue("");
    // 草稿換新了也要重新載入
    if (result.ok || draft) router.refresh();
    return result;
  }, initial);
  const blocked = Boolean(blockedReason);
  // 沒有自己選的時候回最新那則；畫面更新後有新的回覆，也跟著換
  const [picked, setPicked] = useState("");
  const target = open?.targets.find((x) => x.id === picked) ?? open?.targets[0];
  const [linkNote, setLinkNote] = useState("");
  const addLink = (url: string) => {
    const next = [value.trimEnd(), url].filter(Boolean).join("\n");
    setLinkNote(next.length > MAX_LENGTH ? t.threads.tooLong : "");
    if (url && next.length <= MAX_LENGTH) setValue(next);
  };

  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="contactId" value={contactId} />
      {draft ? <input type="hidden" name="draftId" value={draft.id} /> : null}
      {open && target ? (
        <div>
          <label className="label" htmlFor={`${id}-target`}>
            {t.threads.target}
          </label>
          <select id={`${id}-target`} name="messageId" className="field" value={target.id} onChange={(event) => setPicked(event.target.value)}>
            {open.targets.map((x) => (
              <option key={x.id} value={x.id}>
                {x.body.length > 40 ? `${x.body.slice(0, 40)}…` : x.body || t.threads.empty}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <label className={draft ? "block font-medium" : "sr-only"} htmlFor={`${id}-text`}>
        {draft ? text.draftTitle : text.replyLabel}
      </label>
      {draft ? <p className="muted text-[0.86rem]">{draft.reason === "sensitive" && draft.topic ? text.draftSensitive(text.topics[draft.topic]) : text.draftWhy[draft.reason]}</p> : null}
      <textarea
        id={`${id}-text`}
        name="text"
        rows={draft ? 4 : 3}
        required
        maxLength={MAX_LENGTH}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        disabled={blocked}
        placeholder={blocked ? text.blocked : text.placeholder}
        aria-describedby={`${id}-rule`}
        className="field disabled:bg-line-soft disabled:text-ink-faint"
      />
      {draft && draft.reason !== "sensitive" && !blocked ? (
        <label className="flex items-start gap-2 text-[0.9rem]">
          <input type="checkbox" name="learn" className="mt-1" />
          <span className="min-w-0">
            {text.learn}
            <span className="muted block text-[0.84rem] [overflow-wrap:anywhere]">{text.learnHint}</span>
          </span>
        </label>
      ) : null}
      {open && open.pages.length > 0 && !blocked ? (
        <div>
          <label className="label" htmlFor={`${id}-link`}>
            {t.threads.addLink}
          </label>
          <select id={`${id}-link`} className="field" value="" onChange={(event) => addLink(event.target.value)}>
            <option value="">{t.threads.pickLink}</option>
            {open.pages.map((page) => (
              <option key={page.url} value={page.url}>
                {page.title}
              </option>
            ))}
          </select>
          {linkNote ? <p className="hint text-alert" role="alert">{linkNote}</p> : null}
        </div>
      ) : null}
      <ActionMessage state={state} />
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <p id={`${id}-rule`} className={`hint mt-0 min-w-0 flex-1 basis-60 ${blocked ? "text-alert" : ""}`}>
          {blockedReason || rule}
        </p>
        <div className="flex shrink-0 items-center gap-3">
          <span className="faint text-[0.8rem]" aria-hidden="true">
            {value.length}／{MAX_LENGTH}
          </span>
          {draft ? <ActionButton action={discardDraftAction.bind(null, draft.id)} className="btn">{text.discard}</ActionButton> : null}
          {blocked ? (
            <button type="submit" className="btn btn-primary" disabled>
              {text.send}
            </button>
          ) : (
            <SubmitButton>{text.send}</SubmitButton>
          )}
        </div>
      </div>
    </form>
  );
}
