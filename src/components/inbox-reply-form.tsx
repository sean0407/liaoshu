"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { sendAgentReplyAction } from "@/app/actions/contacts";
import type { ActionState } from "@/app/actions/types";
import { ActionMessage, SubmitButton } from "./form-bits";

const initial: ActionState = {};
const MAX_LENGTH = 300;

/**
 * 收件匣的真人回覆表單。
 * blockedReason 有值代表現在不能回覆（例如超過 24 小時），輸入框會停用並顯示原因；
 * rule 是表單下方那一行規則說明。
 */
export function InboxReplyForm({ contactId, rule, blockedReason }: { contactId: string; rule: string; blockedReason?: string | null }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [state, action] = useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await sendAgentReplyAction(prev, formData);
    if (result.ok) {
      setText("");
      router.refresh();
    }
    return result;
  }, initial);
  const blocked = Boolean(blockedReason);

  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="contactId" value={contactId} />
      <label className="sr-only" htmlFor="inbox-reply-text">
        回覆內容
      </label>
      <textarea
        id="inbox-reply-text"
        name="text"
        rows={3}
        required
        maxLength={MAX_LENGTH}
        value={text}
        onChange={(event) => setText(event.target.value)}
        disabled={blocked}
        placeholder={blocked ? "現在不能回覆這位顧客" : "輸入要回覆顧客的訊息"}
        aria-describedby="inbox-reply-rule"
        className="field disabled:bg-line-soft disabled:text-ink-faint"
      />
      <ActionMessage state={state} />
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <p id="inbox-reply-rule" className={`hint mt-0 min-w-0 flex-1 basis-60 ${blocked ? "text-alert" : ""}`}>
          {blockedReason || rule}
        </p>
        <div className="flex shrink-0 items-center gap-3">
          <span className="faint text-[0.8rem]" aria-hidden="true">
            {text.length}／{MAX_LENGTH}
          </span>
          {blocked ? (
            <button type="submit" className="btn btn-primary" disabled>
              送出
            </button>
          ) : (
            <SubmitButton>送出</SubmitButton>
          )}
        </div>
      </div>
    </form>
  );
}
