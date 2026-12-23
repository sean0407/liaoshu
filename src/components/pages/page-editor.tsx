"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { deletePageAction, savePageAction, setPageStatusAction } from "@/app/actions/pages";
import type { ActionState } from "@/app/actions/types";
import { t } from "@/i18n/app";
import { switchKind } from "@/lib/pages/draft";
import { findBlanks, findText, listTexts, setText } from "@/lib/pages/texts";
import { MAX_QUESTIONS, PAGE_KINDS, PAGE_LIMITS, PAGE_LOCALES, PAGE_THEMES, tidyContent, toPublicPage, type PageContent, type PageKind, type PageLocale } from "@/lib/pages/types";
import { ActionMessage } from "../form-bits";
import { CopyLink } from "./copy-link";
import { PageCanvas, stepOf, type Step } from "./page-canvas";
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

/** fresh：剛從「做一個活動」建立好，先說明怎麼改。blocked：被平台停用，不能再上線。searchOpen：整站開放搜尋引擎收錄了沒。drawn：已經開獎，名額與截止時間不能再改 */
export function PageEditor({ initial, lineChannels = [], fresh = false, blocked = false, drawn = false, searchOpen = true }: { initial: PageDraft; lineChannels?: LineChannel[]; fresh?: boolean; blocked?: boolean; drawn?: boolean; searchOpen?: boolean }) {
  const router = useRouter();
  const [draft, setDraft] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [chosenStep, setStep] = useState<Step>("open");
  const [play, setPlay] = useState(false);
  const [opened, setOpened] = useState(false);
  const body = useRef<HTMLDivElement>(null);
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
  /** 開獎後先看結果，活動內容收起來；改到一半的不收 */
  const folded = drawn && !opened && !dirty;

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
  const setKind = (kind: PageKind) => {
    if (kind === content.kind) return;
    edits.current += 1;
    setState({});
    setDraft((d) => switchKind(d, kind));
  };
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
        if (result.error) {
          // 一次只看得到一段，沒填的那格要直接帶到眼前
          const empty = listTexts(draft).find((item) => !item.value.trim() && item.key !== "giftUrl");
          if (empty) {
            setPlay(false);
            setStep(stepOf(empty.key));
          }
          return setState(result);
        }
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

  const steps: { step: Step; name: string; label: string }[] = [
    { step: "open", name: text.sectionOpen, label: text.sectionOpen },
    ...content.questions.map((_, i) => ({ step: i, name: `${i + 1}`, label: text.question(i + 1) })),
    ...(quiz ? [{ step: "results" as const, name: text.stepResults, label: text.sectionResults }] : []),
    { step: "gift", name: draw ? text.stepDraw : text.stepGift, label: draw ? text.stepDraw : text.stepGift },
  ];
  // 換玩法或刪掉題目後，原本那一段可能已經不在
  const step = steps.some((s) => s.step === chosenStep) ? chosenStep : "open";
  const edit = (key: string) => {
    setOpened(true);
    setPlay(false);
    setStep(stepOf(key));
    setEditing(key);
  };
  const addQuestion = () => {
    setPlay(false);
    setStep(content.questions.length);
    setContent({ questions: [...content.questions, { prompt: "", options: [0, 1].map((n) => ({ label: "", tag: "", result: quiz ? n : 0 })) }] });
  };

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
                <button type="button" className="cursor-pointer text-left underline underline-offset-2 [overflow-wrap:anywhere]" onClick={() => edit(blank.key)}>
                  {text.blank(blank.what, blank.label)}
                </button>
              </li>
            ))}
            {missingLink ? (
              <li>
                <button type="button" className="cursor-pointer text-left underline underline-offset-2" onClick={() => edit("giftUrl")}>
                  {text.missingLink}
                </button>
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}

      {folded ? (
        <button type="button" className="btn" onClick={() => {
            setOpened(true);
            requestAnimationFrame(() => body.current?.focus());
          }}>
          {text.openContent}
        </button>
      ) : null}
      <div ref={body} tabIndex={-1} className="grid gap-8 outline-none lg:grid-cols-[minmax(0,23.5rem)_minmax(0,24rem)] lg:gap-14" hidden={folded}>
        {/* 手機放在表單外面：試玩時粉絲的「寄給我」也是一張表單，包在一起會變成儲存活動 */}
        <div className="min-w-0">
          <div role="group" aria-label={text.steps} className="canvas-steps">
            {steps.map((s) => (
              <button key={s.step} type="button" className="canvas-step" aria-label={s.label} aria-pressed={!play && step === s.step} onClick={() => (setPlay(false), setStep(s.step))}>
                {s.name}
              </button>
            ))}
            {content.questions.length < MAX_QUESTIONS[content.kind] ? (
              <button type="button" className="canvas-step" aria-label={text.addQuestion} title={text.addQuestion} onClick={addQuestion}>
                ＋
              </button>
            ) : null}
            <button type="button" className="canvas-step ml-auto" onClick={() => (setRound((n) => n + 1), setPlay(!play))}>
              {play ? text.keepEditing : text.canvasPlay}
            </button>
          </div>
          <div className="phone mt-3">
            <div className="phone-screen" data-fan-scroll data-open={play ? undefined : ""}>
              {play ? (
                <PageChat key={`${round}:${preview.line}:${draft.locale}:${content.kind}`} page={preview} preview={{ thanks: content.thanks, giftUrl: draw ? "" : content.giftUrl }} />
              ) : (
                <PageCanvas page={draft} step={step} onEdit={edit} onChange={setContent} />
              )}
            </div>
          </div>
          {play ? (
            <div className="mt-2 flex items-center justify-between gap-3">
              <p className="hint !mt-0">{text.previewNote}</p>
              <button type="button" className="btn btn-ghost btn-sm shrink-0" onClick={() => setRound((n) => n + 1)}>
                {text.restart}
              </button>
            </div>
          ) : null}
          {!play && typeof step === "number" ? (
            <button type="button" className="btn btn-ghost btn-sm btn-danger mt-2" onClick={(event) => {
                const steps = event.currentTarget.parentElement?.querySelector(".canvas-steps");
                requestAnimationFrame(() => steps?.querySelector<HTMLElement>("[aria-pressed=true]")?.focus({ preventScroll: true }));
                setStep(step > 0 ? step - 1 : "open");
                setContent({ questions: content.questions.filter((_, i) => i !== step) });
              }}>
              {text.removeQuestion}
            </button>
          ) : null}
        </div>

        <form
          id={formId}
          className="min-w-0 space-y-5 lg:pt-2"
          onSubmit={(event) => {
            event.preventDefault();
            save(false);
          }}
        >
          {/* 上線過就不能換玩法 */}
          {draft.status === "draft" ? (
            <div role="group" aria-label={text.kind}>
              <p className="label">{text.kind}</p>
              <div className="segment !grid-cols-3">
                {PAGE_KINDS.map((kind) => (
                  <button key={kind} type="button" aria-pressed={content.kind === kind} onClick={() => setKind(kind)}>
                    {t.pages.kinds[kind]}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <div role="group" aria-label={text.theme}>
            <p className="label">{text.theme}</p>
            <div className="flex flex-wrap gap-2.5">
              {PAGE_THEMES.map((theme) => (
                <button key={theme} type="button" className="fan-swatch" data-theme={theme} aria-label={text.themes[theme]} title={text.themes[theme]} aria-pressed={content.theme === theme} onClick={() => setContent({ theme })} />
              ))}
            </div>
          </div>
          {draw && !drawn ? (
            <div className="flex flex-wrap gap-4 [&>:last-child]:min-w-0 [&>:last-child]:flex-1 [&>:last-child]:basis-56">
              <Field label={text.winners}>
                {(id) => (
                  <input
                    id={id}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={PAGE_LIMITS.winners}
                    className="field !w-20"
                    value={Number.isNaN(content.winners) ? "" : content.winners}
                    onChange={(e) => setContent({ winners: e.target.valueAsNumber })}
                  />
                )}
              </Field>
              {endsAtField}
            </div>
          ) : null}
          {lineChannels.length > 0 ? (
            <Field label={text.way}>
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
          <details className="more">
            <summary>{text.sectionMore}</summary>
            <div className="mt-4 space-y-4">
              {draw ? null : endsAtField}
              <Field label={text.tags} hint={text.tagsHint}>
                {(id, hint) => <input id={id} aria-describedby={hint} className="field" maxLength={340} value={draft.tags} onChange={(e) => set({ tags: e.target.value })} />}
              </Field>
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
              <button type="button" className="btn btn-ghost btn-sm btn-danger" disabled={pending} onClick={remove}>
                {text.delete}
              </button>
            </div>
          </details>
        </form>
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
