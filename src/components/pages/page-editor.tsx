"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { deletePageAction, savePageAction, setPageStatusAction } from "@/app/actions/pages";
import type { ActionState } from "@/app/actions/types";
import { t } from "@/i18n/app";
import { switchKind } from "@/lib/pages/draft";
import { findBlanks, findText, setText } from "@/lib/pages/texts";
import { MAX_QUESTIONS, PAGE_KINDS, PAGE_LIMITS, PAGE_LOCALES, PAGE_THEMES, tidyContent, toPublicPage, type PageContent, type PageKind, type PageLocale } from "@/lib/pages/types";
import { ActionMessage } from "../form-bits";
import { CopyLink } from "./copy-link";
import { PageCanvas } from "./page-canvas";
import { PageChat } from "./page-chat";
import { TextSheet } from "./text-sheet";

const text = t.editor;

export type PageDraft = {
  id: string;
  status: "draft" | "live" | "paused";
  title: string;
  locale: PageLocale;
  content: PageContent;
  tags: string;
  /** datetime-local 的值，台灣時間 */
  endsAt: string;
  url: string;
  /** 用哪個 LINE 官方帳號，空字串就是只用 Email */
  lineChannelId: string;
  /** 給搜尋引擎收錄 */
  searchListed: boolean;
};

export type LineChannel = { id: string; name: string; ready: boolean };

function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string, hintId?: string) => ReactNode }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      {children(id, hintId)}
      {hint ? (
        <p id={hintId} className="hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="panel min-w-0 p-4 sm:p-5">
      <legend className="sr-only">{title}</legend>
      <p aria-hidden="true" className="section-title">
        {title}
      </p>
      {hint ? <p className="hint">{hint}</p> : null}
      <div className="mt-3 space-y-4">{children}</div>
    </fieldset>
  );
}

/** fresh：剛從「做一個活動」建立好，先帶客戶看預覽。blocked：被平台停用，不能再上線。searchOpen：整站開放搜尋引擎收錄了沒 */
export function PageEditor({ initial, lineChannels = [], fresh = false, blocked = false, searchOpen = true }: { initial: PageDraft; lineChannels?: LineChannel[]; fresh?: boolean; blocked?: boolean; searchOpen?: boolean }) {
  const router = useRouter();
  const [draft, setDraft] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [tab, setTab] = useState<"edit" | "preview">(fresh ? "preview" : "edit");
  const [play, setPlay] = useState(false);
  /** 正在修改哪一段文字 */
  const [editing, setEditing] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [state, setState] = useState<ActionState>(fresh ? { ok: true, message: text.made } : {});
  const [pending, startTransition] = useTransition();
  // 切到別頁後 Next.js 會把這一頁藏起來保留，寫死的 id 會和其他活動的編輯器撞在一起。
  const formId = useId();
  /** 每改一次加一，用來判斷儲存期間有沒有又改了內容 */
  const edits = useRef(0);
  const { content } = draft;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  // 有還沒儲存的修改時，關掉分頁前先提醒。
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // 剛建立的活動用網址帶著 done=made 過來，看到訊息後就把參數拿掉，重新整理不會再出現。
  useEffect(() => {
    if (fresh) window.history.replaceState(null, "", window.location.pathname);
  }, [fresh]);

  const set = (patch: Partial<PageDraft>) => {
    edits.current += 1;
    setState({}); // 上一次的「已儲存」不再成立
    setDraft((d) => ({ ...d, ...patch }));
  };
  const setContent = (patch: Partial<PageContent>) => {
    edits.current += 1;
    setState({});
    setDraft((d) => ({ ...d, content: { ...d.content, ...patch } }));
  };
  const setQuestion = (index: number, patch: Partial<PageContent["questions"][number]>) =>
    setContent({ questions: content.questions.map((q, i) => (i === index ? { ...q, ...patch } : q)) });
  const setKind = (kind: PageKind) => {
    if (kind === content.kind) return;
    edits.current += 1;
    setState({});
    setDraft((d) => switchKind(d, kind));
  };
  const setResult = (index: number, patch: Partial<PageContent["results"][number]>) =>
    setContent({ results: content.results.map((r, i) => (i === index ? { ...r, ...patch } : r)) });
  /** 移除一種結果，後面的往前補；原本指向它的選項改指第一種 */
  const removeResult = (index: number) =>
    setContent({
      results: content.results.filter((_, i) => i !== index),
      questions: content.questions.map((q) => ({
        ...q,
        options: q.options.map((o) => ({ ...o, result: o.result === index ? 0 : o.result > index ? o.result - 1 : o.result })),
      })),
    });
  const setOption = (qi: number, oi: number, patch: Partial<PageContent["questions"][number]["options"][number]>) =>
    setQuestion(qi, { options: content.questions[qi].options.map((o, i) => (i === oi ? { ...o, ...patch } : o)) });

  function save(publish: boolean) {
    if (publish && blanks.length > 0) return setState({ ok: false, error: text.blanksLeft(blanks.map((b) => b.what).join("、")) });
    const version = edits.current;
    startTransition(async () => {
      try {
        const result = await savePageAction({
          id: draft.id,
          title: draft.title,
          locale: draft.locale,
          content: tidyContent(content),
          tags: draft.tags
            .split(/[,，、\n]/)
            .map((s) => s.trim())
            .filter(Boolean),
          lineChannelId: draft.lineChannelId || null,
          searchListed: draft.searchListed,
          endsAt: draft.endsAt ? `${draft.endsAt}:00+08:00` : null,
        });
        if (result.error) return setState(result);
        let next: ActionState = result;
        let status = draft.status;
        if (publish) {
          next = await setPageStatusAction(draft.id, "live");
          if (next.ok) status = "live";
        }
        // 等待期間又改了內容，就不說「已儲存」，讓畫面顯示還有沒儲存的修改。
        setState(next.error || edits.current === version ? next : {});
        // 只把送出的那一份記成已儲存；等待期間又打的字留著，並顯示還沒儲存。
        setSaved({ ...draft, status });
        setDraft((d) => ({ ...d, status }));
        router.refresh();
      } catch {
        setState({ ok: false, error: text.saveFailed });
      }
    });
  }

  function changeStatus(status: "live" | "paused") {
    if (status === "paused" && !window.confirm(text.pauseConfirm)) return;
    startTransition(async () => {
      const result = await setPageStatusAction(draft.id, status).catch(() => ({ ok: false, error: text.statusFailed }));
      setState(result);
      if (!result.ok) return;
      setDraft((d) => ({ ...d, status }));
      setSaved((d) => ({ ...d, status }));
      router.refresh();
    });
  }

  function remove() {
    if (!window.confirm(text.deleteConfirm)) return;
    startTransition(async () => {
      const result = await deletePageAction(draft.id).catch(() => ({ ok: false, error: text.statusFailed }));
      if (result.ok) router.push("/app/pages");
      else setState(result);
    });
  }

  const endsAt = draft.endsAt ? new Date(`${draft.endsAt}:00+08:00`) : null;
  const preview = toPublicPage({
    slug: "preview",
    title: draft.title || text.title,
    locale: draft.locale,
    updated_at: "",
    ends_at: endsAt && !Number.isNaN(endsAt.getTime()) ? endsAt.toISOString() : null,
    content: { ...content, organizer: content.organizer || text.organizer, giftName: content.giftName || text.giftName },
    line: lineChannels.some((c) => c.id === draft.lineChannelId && c.ready),
  });
  const chosenLine = lineChannels.find((c) => c.id === draft.lineChannelId);
  const quiz = content.kind === "quiz";
  const draw = content.kind === "draw";
  const blanks = findBlanks(draft);
  /** 話裡提到按鈕或連結，卻沒有放連結，粉絲會找不到禮物 */
  const missingLink = !draw && !content.giftUrl && /按鈕|連結|button|link/i.test(content.thanks);

  const endsAtField = (
    <Field label={draw ? text.drawEndsAt : text.endsAt} hint={draw ? text.drawEndsAtHint : text.endsAtHint}>
      {(id, hint) => <input id={id} aria-describedby={hint} type="datetime-local" className="field" value={draft.endsAt} onChange={(e) => set({ endsAt: e.target.value })} />}
    </Field>
  );

  return (
    <div>
      {draft.status === "live" ? (
        <div className="notice notice-info mb-5 flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="min-w-0 flex-1 basis-60 break-all">
            {text.liveAt}：
            <a href={initial.url} target="_blank" rel="noopener" className="underline underline-offset-2">
              {initial.url}
            </a>
          </span>
          <span className="flex flex-wrap gap-2">
            <CopyLink url={initial.url} />
            <Link href={`/app/campaigns/new?page=${initial.id}`} className="btn btn-sm">
              {text.replyToComments}
            </Link>
          </span>
        </div>
      ) : null}

      {blanks.length > 0 || missingLink ? (
        <div className="notice notice-warn mb-5">
          <p className="font-medium">{blanks.length > 0 ? text.blanksTitle : text.checkTitle}</p>
          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {blanks.map((blank, i) => (
              <li key={i}>
                <button type="button" className="cursor-pointer text-left underline underline-offset-2 [overflow-wrap:anywhere]" onClick={() => setEditing(blank.key)}>
                  {text.blank(blank.what, blank.label)}
                </button>
              </li>
            ))}
            {missingLink ? (
              <li>
                <button type="button" className="cursor-pointer text-left underline underline-offset-2" onClick={() => setEditing("giftUrl")}>
                  {text.missingLink}
                </button>
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}

      <div role="group" aria-label={`${text.tabEdit}／${text.tabPreview}`} className="segment mb-4 lg:hidden">
        {(["edit", "preview"] as const).map((key) => (
          <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}>
            {key === "edit" ? text.tabEdit : text.tabPreview}
          </button>
        ))}
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_23.5rem]">
        <form
          id={formId}
          className={`min-w-0 space-y-4 ${tab === "edit" ? "" : "hidden lg:block"}`}
          onSubmit={(event) => {
            event.preventDefault();
            save(false);
          }}
        >
          <Section title={text.kind} hint={draft.status === "draft" ? undefined : text.kindLocked}>
            <div className="kind-list">
              {PAGE_KINDS.map((kind) => (
                <label key={kind} className="kind">
                  <input type="radio" name={`${formId}-kind`} className="sr-only" checked={content.kind === kind} disabled={draft.status !== "draft"} onChange={() => setKind(kind)} />
                  <span className="font-bold">{t.pages.kinds[kind]}</span>
                  <span className="hint !mt-0">{text.kindHints[kind]}</span>
                </label>
              ))}
            </div>
          </Section>

          <Section title={text.sectionOpen}>
            <Field label={text.title} hint={text.titleHint}>
              {(id, hint) => (
                <input id={id} aria-describedby={hint} className="field" maxLength={PAGE_LIMITS.title} value={draft.title} onChange={(e) => set({ title: e.target.value })} />
              )}
            </Field>
            <Field label={text.organizer} hint={text.organizerHint}>
              {(id, hint) => (
                <input id={id} aria-describedby={hint} className="field" maxLength={PAGE_LIMITS.organizer} value={content.organizer} onChange={(e) => setContent({ organizer: e.target.value })} />
              )}
            </Field>
            <Field label={text.intro}>
              {(id) => (
                <textarea id={id} rows={3} className="field" maxLength={PAGE_LIMITS.text} value={content.intro} onChange={(e) => setContent({ intro: e.target.value })} />
              )}
            </Field>
          </Section>

          <Section title={text.sectionAsk} hint={quiz ? text.quizAskHint : text.askHint}>
            {content.questions.map((question, qi) => (
              <div key={qi} className={qi > 0 ? "border-line-soft border-t pt-4" : ""}>
                <Field label={text.question(qi + 1)}>
                  {(id) => (
                    <input id={id} className="field" maxLength={PAGE_LIMITS.text} value={question.prompt} onChange={(e) => setQuestion(qi, { prompt: e.target.value })} />
                  )}
                </Field>
                <div className="option-grid mt-3">
                  <span className="hint !mt-0">{text.optionLabelHead}</span>
                  <span className="hint !mt-0">{quiz ? text.optionResultHead : text.optionTagHead}</span>
                  <span />
                  {question.options.map((option, oi) => (
                    <div key={oi} className="contents">
                      <input aria-label={text.option(oi + 1)} className="field" maxLength={PAGE_LIMITS.option} value={option.label} onChange={(e) => setOption(qi, oi, { label: e.target.value })} />
                      {quiz ? (
                        <select aria-label={text.optionResult(oi + 1)} className="field" value={option.result} onChange={(e) => setOption(qi, oi, { result: Number(e.target.value) })}>
                          {content.results.map((result, ri) => (
                            <option key={ri} value={ri}>
                              {result.title || text.result(ri + 1)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input aria-label={text.optionTag(oi + 1)} className="field" maxLength={PAGE_LIMITS.tag} value={option.tag} onChange={(e) => setOption(qi, oi, { tag: e.target.value })} />
                      )}
                      <button
                        type="button"
                        aria-label={text.removeOption(oi + 1)}
                        title={text.removeOption(oi + 1)}
                        className="btn btn-ghost btn-icon"
                        disabled={question.options.length <= 2}
                        onClick={() => setQuestion(qi, { options: question.options.filter((_, i) => i !== oi) })}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {question.options.length < PAGE_LIMITS.options ? (
                    <button type="button" className="btn btn-sm" onClick={() => setQuestion(qi, { options: [...question.options, { label: "", tag: "", result: 0 }] })}>
                      {text.addOption}
                    </button>
                  ) : null}
                  <button type="button" className="btn btn-ghost btn-sm btn-danger" onClick={() => setContent({ questions: content.questions.filter((_, i) => i !== qi) })}>
                    {text.removeQuestion}
                  </button>
                </div>
              </div>
            ))}
            {content.questions.length < MAX_QUESTIONS[content.kind] ? (
              <button
                type="button"
                className="btn"
                onClick={() =>
                  setContent({
                    questions: [
                      ...content.questions,
                      {
                        prompt: "",
                        options: [
                          { label: "", tag: "", result: 0 },
                          { label: "", tag: "", result: quiz ? 1 : 0 },
                        ],
                      },
                    ],
                  })
                }
              >
                {text.addQuestion}
              </button>
            ) : null}
          </Section>

          {quiz ? (
            <Section title={text.sectionResults} hint={text.resultsHint}>
              {content.results.map((result, ri) => (
                <div key={ri} role="group" aria-label={text.result(ri + 1)} className={`space-y-3 ${ri > 0 ? "border-line-soft border-t pt-4" : ""}`}>
                  <Field label={text.resultTitle(ri + 1)}>
                    {(id) => <input id={id} className="field" maxLength={PAGE_LIMITS.resultTitle} value={result.title} onChange={(e) => setResult(ri, { title: e.target.value })} />}
                  </Field>
                  <Field label={text.resultBody(ri + 1)}>
                    {(id) => <textarea id={id} rows={2} className="field" maxLength={PAGE_LIMITS.text} value={result.body} onChange={(e) => setResult(ri, { body: e.target.value })} />}
                  </Field>
                  <Field label={text.resultTag(ri + 1)}>
                    {(id) => <input id={id} className="field" maxLength={PAGE_LIMITS.tag} value={result.tag} onChange={(e) => setResult(ri, { tag: e.target.value })} />}
                  </Field>
                  {content.results.length > 2 ? (
                    <button type="button" className="btn btn-ghost btn-sm btn-danger" onClick={() => removeResult(ri)}>
                      {text.removeResult(ri + 1)}
                    </button>
                  ) : null}
                </div>
              ))}
              {content.results.length < PAGE_LIMITS.results ? (
                <button type="button" className="btn" onClick={() => setContent({ results: [...content.results, { title: "", body: "", tag: "" }] })}>
                  {text.addResult}
                </button>
              ) : null}
            </Section>
          ) : null}

          <Section title={draw ? text.sectionDraw : text.sectionGift}>
            <Field label={draw ? text.prize : text.giftName}>
              {(id) => (
                <input id={id} className="field" maxLength={PAGE_LIMITS.gift} value={content.giftName} onChange={(e) => setContent({ giftName: e.target.value })} />
              )}
            </Field>
            {draw ? (
              <>
                <Field label={text.winners}>
                  {(id) => (
                    <input
                      id={id}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={PAGE_LIMITS.winners}
                      className="field max-w-32"
                      value={Number.isNaN(content.winners) ? "" : content.winners}
                      onChange={(e) => setContent({ winners: e.target.valueAsNumber })}
                    />
                  )}
                </Field>
                {endsAtField}
                <Field label={text.rules} hint={text.rulesHint}>
                  {(id, hint) => (
                    <textarea id={id} aria-describedby={hint} rows={6} className="field" maxLength={PAGE_LIMITS.rules} value={content.rules} onChange={(e) => setContent({ rules: e.target.value })} />
                  )}
                </Field>
              </>
            ) : (
              <Field label={text.giftUrl} hint={text.giftUrlHint}>
                {(id, hint) => (
                  <input id={id} aria-describedby={hint} inputMode="url" placeholder="https://" className="field" maxLength={500} value={content.giftUrl} onChange={(e) => setContent({ giftUrl: e.target.value })} />
                )}
              </Field>
            )}
            <Field label={draw ? text.drawThanks : text.thanks} hint={draw ? undefined : text.thanksHint}>
              {(id, hint) => (
                <textarea id={id} aria-describedby={hint} rows={3} className="field" maxLength={PAGE_LIMITS.text} value={content.thanks} onChange={(e) => setContent({ thanks: e.target.value })} />
              )}
            </Field>
          </Section>

          <Section title={text.sectionWay} hint={text.wayHint}>
            {lineChannels.length > 0 ? (
              <Field label={text.way} hint={draft.lineChannelId ? text.wayLineHint : undefined}>
                {(id) => (
                  <select id={id} className="field" value={draft.lineChannelId} onChange={(e) => set({ lineChannelId: e.target.value })}>
                    <option value="">{text.wayEmail}</option>
                    {lineChannels.map((channel) => (
                      <option key={channel.id} value={channel.id}>
                        {text.wayLine(channel.name)}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            ) : (
              <p>
                {text.wayNoLine}{" "}
                <Link href="/app/channels/line" className="text-jade-deep underline underline-offset-2">
                  {t.line.connect}
                </Link>
              </p>
            )}
            {chosenLine && !chosenLine.ready ? <p className="notice notice-warn">{text.wayNotReady(chosenLine.name)}</p> : null}
          </Section>

          <Section title={text.sectionMore}>
            <fieldset>
              <legend className="label">{text.theme}</legend>
              <div className="flex flex-wrap gap-2">
                {PAGE_THEMES.map((theme) => (
                  <label key={theme} className="fan-swatch" data-theme={theme}>
                    <input type="radio" name="theme" className="sr-only" checked={content.theme === theme} onChange={() => setContent({ theme })} />
                    <span aria-hidden="true" />
                    {text.themes[theme]}
                  </label>
                ))}
              </div>
            </fieldset>
            <Field label={text.tags} hint={text.tagsHint}>
              {(id, hint) => <input id={id} aria-describedby={hint} className="field" maxLength={340} value={draft.tags} onChange={(e) => set({ tags: e.target.value })} />}
            </Field>
            {draw ? null : endsAtField}
            <Field label={text.locale} hint={text.localeHint}>
              {(id, hint) => (
                <select id={id} aria-describedby={hint} className="field" value={draft.locale} onChange={(e) => set({ locale: e.target.value as PageLocale })}>
                  {PAGE_LOCALES.map((locale) => (
                    <option key={locale} value={locale}>
                      {text.locales[locale]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <div>
              <label className="flex cursor-pointer items-start gap-2.5 py-2">
                <input type="checkbox" className="mt-1" checked={draft.searchListed} aria-describedby={`${formId}-search`} onChange={(e) => set({ searchListed: e.target.checked })} />
                <span>{text.searchListed}</span>
              </label>
              <p id={`${formId}-search`} className="hint">
                {text.searchListedHint}
                {searchOpen ? null : text.searchNotOpen}
              </p>
            </div>
          </Section>
        </form>

        <div className={`min-w-0 ${tab === "preview" ? "" : "hidden lg:block"}`}>
          <div className="lg:sticky lg:top-6">
            <div role="group" aria-label={text.tabPreview} className="segment mb-3">
              {[false, true].map((value) => (
                <button key={String(value)} type="button" aria-pressed={play === value} onClick={() => setPlay(value)}>
                  {value ? text.canvasPlay : text.canvasEdit}
                </button>
              ))}
            </div>
            <div className="phone">
              <div className="phone-screen" data-fan-scroll data-open={play ? undefined : ""}>
                {play ? (
                <PageChat key={`${round}:${preview.line}:${draft.locale}:${content.kind}:${content.questions.map((q) => q.options.length).join()}`} page={preview} preview={{ thanks: content.thanks, giftUrl: draw ? "" : content.giftUrl }} />
                ) : (
                  <PageCanvas page={draft} onEdit={setEditing} />
                )}
              </div>
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <p className="hint !mt-0">{play ? text.previewNote : text.canvasNote}</p>
              {play ? (
                <button type="button" className="btn btn-sm" onClick={() => setRound((n) => n + 1)}>
                  {text.restart}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      <div className="save-bar">
        <div className="min-w-0 flex-1 basis-full sm:basis-40">
          {state.error || state.message ? <ActionMessage state={state} /> : dirty ? <p className="muted text-[0.88rem]">{text.unsaved}</p> : null}
        </div>
        {draft.status !== "draft" && !blocked ? (
          <button
            type="button"
            className="btn"
            disabled={pending}
            onClick={() => (draft.status === "live" ? changeStatus("paused") : dirty ? save(true) : changeStatus("live"))}
          >
            {draft.status === "live" ? text.pause : dirty ? text.resumeDraft : text.resume}
          </button>
        ) : null}
        <button type="submit" form={formId} className={`btn ${draft.status === "draft" ? "" : "btn-primary"}`} disabled={pending || !dirty}>
          {pending ? text.saving : text.save}
        </button>
        {draft.status === "draft" && !blocked ? (
          <button type="button" className="btn btn-primary" disabled={pending} onClick={() => save(true)}>
            {dirty ? text.publishDraft : text.publish}
          </button>
        ) : null}
      </div>

      <button type="button" className="btn btn-ghost btn-sm btn-danger mt-6" disabled={pending} onClick={remove}>
        {text.delete}
      </button>
      {editing && findText(draft, editing) ? (
        <TextSheet
          key={editing}
          page={draft}
          item={findText(draft, editing)!}
          onClose={() => setEditing(null)}
          onApply={(value) => {
            const { title, content } = setText(draft, editing, value);
            if (title !== draft.title || JSON.stringify(content) !== JSON.stringify(draft.content)) set({ title, content });
            setEditing(null);
          }}
        />
      ) : null}
    </div>
  );
}
