"use client";

import { useState, useTransition } from "react";
import { unsubscribeAction } from "@/app/actions/unsubscribe";
import { fanText } from "@/i18n/fan";
import type { PageLocale } from "@/lib/pages/types";

export function Unsubscribe({ token, organizer, email, done, locale }: { token: string; organizer: string; email: string; done: boolean; locale: PageLocale }) {
  const text = fanText(locale).unsubscribe;
  const [state, setState] = useState<"ask" | "done" | "failed">(done ? "done" : "ask");
  const [pending, startTransition] = useTransition();
  if (state === "done") {
    return (
      <div role="status">
        <h1 className="page-title">{text.doneTitle}</h1>
        <p className="mt-3 [overflow-wrap:anywhere]">{text.doneBody(organizer, email)}</p>
      </div>
    );
  }
  return (
    <>
      <h1 className="page-title">{text.title}</h1>
      <p className="mt-3 [overflow-wrap:anywhere]">{text.body(organizer, email)}</p>
      {state === "failed" ? (
        <p role="alert" className="notice notice-error mt-4">
          {text.failed}
        </p>
      ) : null}
      <button
        type="button"
        className="btn btn-primary mt-5"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const { ok } = await unsubscribeAction(token).catch(() => ({ ok: false }));
            setState(ok ? "done" : "failed");
          })
        }
      >
        {pending ? text.pending : text.button}
      </button>
    </>
  );
}
