"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState, useTransition } from "react";
import { fromTemplateAction, makePageAction, type CreateState } from "@/app/actions/page-ai";
import { t } from "@/i18n/app";
import { PAGE_KINDS, type PageKind } from "@/lib/pages/types";
import { useReady } from "@/lib/use-ready";

const text = t.start;

/** 做一個活動：說一句話讓 AI 寫好，或選範本填空。兩種都會先存成草稿，再到編輯頁修改。 */
export function PageStart({ ai, limits }: { ai: { ready: boolean; left: number; limit: number }; limits: { wish: number; topic: number; gift: number } }) {
  const router = useRouter();
  const id = useId();
  const template = useRef<HTMLFormElement>(null);
  const ready = useReady();
  const [wish, setWish] = useState("");
  const [kind, setKind] = useState<PageKind>("claim");
  const [topic, setTopic] = useState("");
  const [gift, setGift] = useState("");
  const [giftUrl, setGiftUrl] = useState("");
  const [state, setState] = useState<CreateState & { from?: "ai" | "template" }>({});
  const [running, setRunning] = useState<"ai" | "template" | null>(null);
  const [pending, startTransition] = useTransition();
  const created = useRef(false);

  // 做好後會換到編輯頁，這一頁被 Next.js 藏起來保留。下次打開要是空白的，不會誤以為上一個還沒做好。
  useLayoutEffect(
    () => () => {
      if (!created.current) return;
      created.current = false;
      setWish("");
      setTopic("");
      setGift("");
      setGiftUrl("");
      setState({});
    },
    [],
  );

  // AI 幫不上忙時，把範本帶到眼前
  useEffect(() => {
    if (state.fallback) template.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [state]);

  function create(from: "ai" | "template", run: () => Promise<CreateState>) {
    setState({});
    setRunning(from);
    startTransition(async () => {
      const result = await run().catch(() => ({ error: from === "ai" ? text.errors.failed : text.errors.save, fallback: from === "ai" }) as CreateState);
      if (!result.id) return setState({ ...result, from });
      created.current = true;
      // 包在 transition 裡，換頁完成前按鈕維持停用，不會按出兩份
      startTransition(() => router.push(`/app/pages/${result.id}?done=made`));
    });
  }

  const error = (from: "ai" | "template") =>
    state.error && state.from === from ? (
      <p role="alert" className="notice notice-error mt-3">
        {state.error}
      </p>
    ) : null;
  const canAsk = ai.ready && ai.left > 0;

  return (
    <div className="max-w-2xl space-y-8">
      {canAsk ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            create("ai", () => makePageAction(wish));
          }}
        >
          <label className="section-title !text-[1.15rem]" htmlFor={`${id}-wish`}>
            {text.wish}
          </label>
          <textarea id={`${id}-wish`} rows={4} required maxLength={limits.wish} className="field mt-3 text-[1.05rem]" placeholder={text.placeholder} value={wish} readOnly={pending} onChange={(e) => setWish(e.target.value)} />
          <p className="hint">{text.exampleLabel}</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {text.examples.map((example) => (
              <li key={example}>
                <button type="button" className="chip-button" disabled={pending} onClick={() => setWish(example)}>
                  {example}
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
            <button type="submit" className="btn btn-primary btn-lg" disabled={pending || !ready}>
              {pending && running === "ai" ? text.making : text.make}
            </button>
            <span className="muted text-[0.88rem]">{text.left(ai.left)}</span>
          </div>
          <p className="hint">{text.note}</p>
          {error("ai")}
        </form>
      ) : (
        <p className="notice notice-info">{ai.ready ? text.errors.quota(ai.limit) : text.errors.off}</p>
      )}

      <form
        ref={template}
        className="panel p-4 sm:p-5"
        onSubmit={(event) => {
          event.preventDefault();
          create("template", () => fromTemplateAction({ kind, topic, gift, giftUrl: kind === "draw" ? "" : giftUrl }));
        }}
      >
        <h2 className="section-title">{text.templateTitle}</h2>
        <p className="hint">{text.templateHint}</p>
        <fieldset className="mt-4">
          <legend className="label">{t.editor.kind}</legend>
          <div className="kind-list">
            {PAGE_KINDS.map((option) => (
              <label key={option} className="kind">
                <input type="radio" name={`${id}-kind`} className="sr-only" checked={kind === option} disabled={pending} onChange={() => setKind(option)} />
                <span className="font-bold">{t.pages.kinds[option]}</span>
                <span className="hint !mt-0">{t.editor.kindHints[option]}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor={`${id}-topic`}>
              {text.topic}
            </label>
            <input id={`${id}-topic`} className="field" maxLength={limits.topic} placeholder={text.topicPlaceholder} value={topic} readOnly={pending} onChange={(e) => setTopic(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor={`${id}-gift`}>
              {text.gift[kind]}
            </label>
            <input id={`${id}-gift`} className="field" maxLength={limits.gift} placeholder={text.giftPlaceholder[kind]} value={gift} readOnly={pending} onChange={(e) => setGift(e.target.value)} />
          </div>
          {kind === "draw" ? null : (
            <div className="sm:col-span-2">
              <label className="label" htmlFor={`${id}-gift-url`}>
                {text.giftLink}
              </label>
              <input id={`${id}-gift-url`} type="url" inputMode="url" className="field" maxLength={500} placeholder="https://" value={giftUrl} readOnly={pending} aria-describedby={`${id}-gift-url-hint`} onChange={(e) => setGiftUrl(e.target.value)} />
              <p id={`${id}-gift-url-hint`} className="hint">
                {text.giftLinkHint}
              </p>
            </div>
          )}
        </div>
        <button type="submit" className={`btn mt-5 ${canAsk ? "" : "btn-primary"}`} disabled={pending || !ready}>
          {pending && running === "template" ? text.creating : text.useTemplate}
        </button>
        {error("template")}
      </form>
    </div>
  );
}
