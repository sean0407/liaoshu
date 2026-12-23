"use client";

import type { MouseEvent, ReactNode } from "react";
import { fanText } from "@/i18n/fan";
import { t } from "@/i18n/app";
import { listTexts } from "@/lib/pages/texts";
import { PAGE_LIMITS, type PageContent, type PageLocale } from "@/lib/pages/types";
import { Slot } from "../slot";

// 點字修改：手機裡就是粉絲看到的樣子，一次一段。文字點了改字，選項旁邊的小標點了換標籤或測驗結果。

const text = t.editor;

/** 正在看哪一段：開場、第幾題、測驗結果、領取時 */
export type Step = "open" | "results" | "gift" | number;

/** 這段文字在哪一段 */
export function stepOf(key: string): Step {
  const question = /^questions\.(\d+)\./.exec(key);
  if (question) return Number(question[1]);
  return key.startsWith("results.") ? "results" : ["organizer", "title", "intro"].includes(key) ? "open" : "gift";
}

type Question = PageContent["questions"][number];

/** 移除的按鈕會跟著消失，焦點先移到「加一個」，鍵盤才不會回到頁首 */
const focusAdd = (event: MouseEvent<HTMLElement>) => {
  const page = event.currentTarget.closest(".fan-page");
  requestAnimationFrame(() => page?.querySelector<HTMLElement>(".canvas-add")?.focus({ preventScroll: true }));
};

export function PageCanvas({ page, step, onEdit, onChange }: { page: { title: string; locale: PageLocale; content: PageContent }; step: Step; onEdit: (key: string) => void; onChange: (patch: Partial<PageContent>) => void }) {
  const { content } = page;
  const { questions, results } = content;
  const fan = fanText(page.locale);
  const quiz = content.kind === "quiz";
  const draw = content.kind === "draw";
  const texts = new Map(listTexts(page).map((item) => [item.key, item]));
  const edit = (key: string, show?: (value: string) => string) => {
    const item = texts.get(key)!;
    const shown = show && item.value ? show(item.value) : item.value;
    return (
      <button type="button" className="fan-edit" data-empty={shown ? undefined : ""} aria-label={shown ? text.editText(item.label, shown) : undefined} onClick={() => onEdit(key)}>
        {shown || text.empty(item.label)}
      </button>
    );
  };
  const say = (children: ReactNode) => <div className="fan-bubble fan-bubble-host">{children}</div>;

  const setResult = (index: number, patch: Partial<PageContent["results"][number]>) => onChange({ results: results.map((r, i) => (i === index ? { ...r, ...patch } : r)) });
  /** 移除一種結果，後面的往前補；原本指向它的選項改指第一種 */
  const removeResult = (index: number) =>
    onChange({
      results: results.filter((_, i) => i !== index),
      questions: questions.map((q) => ({ ...q, options: q.options.map((o) => ({ ...o, result: o.result === index ? 0 : o.result > index ? o.result - 1 : o.result })) })),
    });

  /** 這個活動用過的標籤，點了就能重複使用 */
  const used = [...new Set([...questions.flatMap((q) => q.options.map((o) => o.tag)), ...results.map((r) => r.tag)].filter(Boolean))];
  const tag = (label: string, value: string, onPick: (tag: string) => void) => (
    <Slot
      label={label}
      value={value}
      text={value || text.noTag}
      options={[...used.map((name) => ({ value: name, label: name })), ...(value ? [{ value: "", label: text.clearTag }] : [])]}
      onPick={onPick}
      custom={{ placeholder: text.newTag, max: PAGE_LIMITS.tag, onWrite: onPick }}
    />
  );

  const question = (qi: number) => {
    const { options } = questions[qi];
    const set = (patch: Partial<Question>) => onChange({ questions: questions.map((q, i) => (i === qi ? { ...q, ...patch } : q)) });
    const setOption = (oi: number, patch: Partial<Question["options"][number]>) => set({ options: options.map((o, i) => (i === oi ? { ...o, ...patch } : o)) });
    return (
      <>
        {say(edit(`questions.${qi}.prompt`))}
        <div className="fan-options">
          {options.map((option, oi) => (
            <div key={oi} className="fan-option canvas-option">
              <span className="min-w-0 flex-1">{edit(`questions.${qi}.options.${oi}.label`)}</span>
              <span className="canvas-chip" data-result={quiz ? option.result : undefined}>
                {quiz ? (
                  <Slot
                    label={text.optionResult(oi + 1)}
                    value={String(option.result)}
                    text={results[option.result]?.title || text.result(option.result + 1)}
                    options={results.map((r, ri) => ({ value: String(ri), label: r.title || text.result(ri + 1) }))}
                    onPick={(value) => setOption(oi, { result: Number(value) })}
                  />
                ) : (
                  tag(text.optionTag(oi + 1), option.tag, (value) => setOption(oi, { tag: value }))
                )}
              </span>
              {options.length > 2 ? (
                <button type="button" className="canvas-remove" aria-label={text.removeOption(oi + 1)} onClick={(event) => (focusAdd(event), set({ options: options.filter((_, i) => i !== oi) }))}>
                  ×
                </button>
              ) : null}
            </div>
          ))}
        </div>
        {options.length < PAGE_LIMITS.options ? (
          <button type="button" className="canvas-add" onClick={() => set({ options: [...options, { label: "", tag: "", result: 0 }] })}>
            ＋ {text.addOption}
          </button>
        ) : null}
      </>
    );
  };

  return (
    <div className="fan-page" data-theme={content.theme} lang={page.locale === "en" ? "en" : "zh-Hant-TW"}>
      {step === "open" ? (
        <header className="fan-band">
          <div className="fan-column">
            <p className="fan-host">{edit("organizer", fan.hostedBy)}</p>
            <p className="fan-title">{edit("title")}</p>
          </div>
        </header>
      ) : null}
      <div className={`fan-column fan-talk pb-8 ${step === "open" ? "" : "!mt-0 pt-6"}`}>
        {step === "open" ? say(edit("intro")) : null}
        {typeof step === "number" && questions[step] ? question(step) : null}
        {step === "results" ? (
          <>
            <p className="fan-soft">{text.resultsHint}</p>
            {results.map((result, ri) => (
              <div key={ri} role="group" aria-label={text.result(ri + 1)} className="fan-result relative !pr-12">
                <p className="fan-result-title">{edit(`results.${ri}.title`)}</p>
                <div className="mt-2">{edit(`results.${ri}.body`)}</div>
                <span className="canvas-chip mt-3" data-result={ri}>
                  {tag(text.resultTag(ri + 1), result.tag, (value) => setResult(ri, { tag: value }))}
                </span>
                {results.length > 2 ? (
                  <button type="button" className="canvas-remove absolute top-2 right-2" aria-label={text.removeResult(ri + 1)} onClick={(event) => (focusAdd(event), removeResult(ri))}>
                    ×
                  </button>
                ) : null}
              </div>
            ))}
            {results.length < PAGE_LIMITS.results ? (
              <button type="button" className="canvas-add" onClick={() => onChange({ results: [...results, { title: "", body: "", tag: "" }] })}>
                ＋ {text.addResult}
              </button>
            ) : null}
          </>
        ) : null}
        {step === "gift" ? (
          <>
            {say(edit("thanks"))}
            <div className="fan-gift">
              <p className="fan-soft">{texts.get("giftName")!.label}</p>
              <p className="font-bold">{edit("giftName")}</p>
              {draw ? (
                <>
                  <p className="fan-soft mt-2">{text.rules}</p>
                  <div className="text-[0.88rem]">{edit("rules")}</div>
                </>
              ) : (
                <button type="button" className="fan-link mt-1 text-left [overflow-wrap:anywhere]" aria-label={content.giftUrl ? text.editText(text.giftUrl, content.giftUrl) : undefined} onClick={() => onEdit("giftUrl")}>
                  {content.giftUrl || text.giftUrlEmpty}
                </button>
              )}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
