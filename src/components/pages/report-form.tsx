"use client";

import { useId, useState, useTransition, type FormEvent } from "react";
import { reportPageAction } from "@/app/actions/report";
import { fanText } from "@/i18n/fan";
import { BRAND } from "@/lib/brand";
import type { PageLocale } from "@/lib/pages/types";
import { prepareProof, takeProof } from "@/lib/proof-client";
import { useReady } from "@/lib/use-ready";

type Reason = Parameters<typeof reportPageAction>[0]["reason"];

export function ReportForm({ slug, locale }: { slug: string; locale: PageLocale }) {
  const text = fanText(locale).report;
  const id = useId();
  const ready = useReady();
  const [reason, setReason] = useState<Reason | null>(null);
  const [detail, setDetail] = useState("");
  const [state, setState] = useState<"done" | "busy" | "failed" | "pick" | null>(null);
  const [pending, startTransition] = useTransition();
  const scope = `report:${slug}`;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!reason) return setState("pick");
    startTransition(async () => {
      setState(
        await takeProof(scope)
          .then((proof) => reportPageAction({ slug, reason, detail, proof }))
          .catch(() => "failed" as const),
      );
    });
  }

  if (state === "done") {
    return (
      <div role="status" className="fan-bubble fan-bubble-host">
        <p>{text.done}</p>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="fan-form">
      <fieldset className="space-y-2">
        <legend className="mb-2 font-bold">{text.reason}</legend>
        {(Object.keys(text.reasons) as Reason[]).map((key) => (
          <label key={key} className="fan-consent">
            <input
              type="radio"
              name={`${id}-reason`}
              checked={reason === key}
              onChange={() => {
                setReason(key);
                setState(null);
                prepareProof(scope);
              }}
            />
            <span>{text.reasons[key]}</span>
          </label>
        ))}
      </fieldset>
      <label className="mt-1" htmlFor={`${id}-detail`}>
        {text.detail}
      </label>
      <textarea id={`${id}-detail`} rows={4} maxLength={1000} value={detail} onChange={(event) => setDetail(event.target.value)} className="fan-input" />
      {state ? (
        <p role="alert" className="fan-error">
          {text[state]}
        </p>
      ) : null}
      <button type="submit" className="fan-button" disabled={pending || !ready}>
        {pending ? text.sending : text.send}
      </button>
      <p className="fan-soft">{text.intro(BRAND.name)}</p>
    </form>
  );
}
