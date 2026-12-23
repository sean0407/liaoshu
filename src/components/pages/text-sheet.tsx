"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { rewriteTextAction } from "@/app/actions/page-ai";
import { t } from "@/i18n/app";
import { setText, type PageText } from "@/lib/pages/texts";
import type { PageContent } from "@/lib/pages/types";

const text = t.editor;

/** 修改一段文字的視窗：直接改，或用一句話請 AI 改。按「換上」才會改到活動內容。 */
export function TextSheet({ page, item, onApply, onClose }: { page: { title: string; content: PageContent }; item: PageText; onApply: (value: string) => void; onClose: () => void }) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState(item.value);
  const [before, setBefore] = useState<string | null>(null);
  const [ask, setAsk] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  function run() {
    if (!ask.trim()) return setError(text.askErrors.empty);
    setError(null);
    startTransition(async () => {
      // 送出眼前這一版，已經手動改過的字才會算進去
      const result = await rewriteTextAction({ key: item.key, ask, page: { title: setText(page, item.key, value).title, content: setText(page, item.key, value).content } }).catch(() => ({ text: undefined, error: text.askErrors.failed }));
      if (!result.text) return setError(result.error ?? text.askErrors.failed);
      setBefore(value);
      setValue(result.text);
      setAsk("");
    });
  }

  const field = {
    id: `${id}-value`,
    className: "field",
    maxLength: item.max,
    value,
    readOnly: pending,
    "aria-describedby": item.hint ? `${id}-hint` : undefined,
    onChange: (event: { target: { value: string } }) => setValue(event.target.value),
  };

  return (
    <dialog ref={dialog} className="sheet" aria-labelledby={`${id}-label`} onCancel={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onApply(value.trim());
        }}
      >
        <label id={`${id}-label`} className="label" htmlFor={field.id}>
          {item.label}
        </label>
        {item.hint ? (
          <p id={`${id}-hint`} className="hint !mt-0 mb-2">
            {item.hint}
          </p>
        ) : null}
        {item.long ? <textarea {...field} rows={item.max > 300 ? 9 : 5} /> : <input {...field} inputMode={item.url ? "url" : undefined} placeholder={item.url ? "https://" : undefined} />}
        <div className="mt-1 flex min-h-8 items-center justify-between gap-3">
          <span className="hint !mt-0">{text.chars(value.length, item.max)}</span>
          {before !== null ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setValue(before);
                setBefore(null);
              }}
            >
              {text.undo}
            </button>
          ) : null}
        </div>

        {item.url ? null : (
          <div className="mt-3">
            <label className="label" htmlFor={`${id}-ask`}>
              {text.askAi}
            </label>
            <div className="flex gap-2">
              <input
                id={`${id}-ask`}
                className="field min-w-0 flex-1"
                maxLength={200}
                placeholder={text.askPlaceholder}
                value={ask}
                onChange={(event) => setAsk(event.target.value)}
                onKeyDown={(event) => {
                  // 選字中的 Enter 是確認中文字，不是送出。Safari 這時 isComposing 已經是 false，只能靠 keyCode 229 分辨
                  if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
                  event.preventDefault();
                  if (!pending) run();
                }}
              />
              <button type="button" className="btn shrink-0" disabled={pending} onClick={run}>
                {pending ? text.asking : text.askRun}
              </button>
            </div>
          </div>
        )}
        {error ? (
          <p role="alert" className="notice notice-error mt-3">
            {error}
          </p>
        ) : null}

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>
            {text.cancel}
          </button>
          <button type="submit" className="btn btn-primary" disabled={pending}>
            {text.apply}
          </button>
        </div>
      </form>
    </dialog>
  );
}
