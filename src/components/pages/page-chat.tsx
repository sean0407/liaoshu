"use client";

import { useEffect, useId, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { claimLinkAction, startLineEntryAction, submitEntryAction } from "@/app/actions/public-page";
import { fanText, type FanErrorCode, type FanText } from "@/i18n/fan";
import { BRAND } from "@/lib/brand";
import type { Linked } from "@/lib/pages/contact-link";
import { deadlineText } from "@/lib/pages/deadline";
import { prepareProof, takeProof } from "@/lib/proof-client";
import { quizResult, type PageLocale, type PageTheme, type PublicPage } from "@/lib/pages/types";
import type { LineInvite } from "@/lib/pages/line-entry";
import { PLATFORM_NAME } from "@/lib/platforms";
import { LineInviteCard } from "./line-invite";
import { useReady } from "@/lib/use-ready";

// 粉絲看到的活動頁：整頁就是一段對話。主辦人在左邊說話，粉絲的回答在右邊。
// 編輯器的預覽用同一個元件，差別只在不會真的送出。

export type PreviewGift = { thanks: string; giftUrl: string; /** 示範時走到最後一步 */ onDone?: (picks: number[]) => void };

export function FanShell({
  theme,
  locale,
  organizer,
  title,
  children,
  slug,
  preview = false,
}: {
  theme: PageTheme;
  locale: PageLocale;
  organizer: string;
  title: string;
  children: ReactNode;
  /** 給頁尾的檢舉連結 */
  slug?: string;
  preview?: boolean;
}) {
  const text = fanText(locale);
  const Title = preview ? "p" : "h1";
  return (
    <div className={`fan-page ${preview ? "" : "min-h-dvh"}`} data-theme={theme} lang={locale === "en" ? "en" : "zh-Hant-TW"}>
      <header className="fan-band">
        <div className="fan-column">
          <p className="fan-host">{text.hostedBy(organizer)}</p>
          <Title className="fan-title">{title}</Title>
        </div>
      </header>
      <div className="fan-column fan-talk">{children}</div>
      <footer className="fan-column fan-foot">
        {preview ? (
          text.poweredBy(BRAND.name)
        ) : (
          // 一般連結：重新載入才算得到有人從活動頁過來（src/lib/source.ts）。驗證頁不送出前一頁的網址，所以直接標明來源
          // eslint-disable-next-line @next/next/no-html-link-for-pages
          <a href="/?utm_source=activity" className="underline-offset-2 hover:underline">
            {text.poweredBy(BRAND.name)}
          </a>
        )}
        {preview ? null : (
          <a href="/me" className="ml-4 underline underline-offset-2">
            {text.mine.link}
          </a>
        )}
        {preview || !slug ? null : (
          <a href={`/p/${slug}/report`} className="ml-4 underline underline-offset-2">
            {text.report.link}
          </a>
        )}
      </footer>
    </div>
  );
}

function Host({ children, fresh = false }: { children: ReactNode; fresh?: boolean }) {
  return <div className={`fan-bubble fan-bubble-host ${fresh ? "fan-in" : ""}`}>{children}</div>;
}

export function GiftBubble({ text, giftName, thanks, giftUrl }: { text: FanText; giftName: string; thanks: string; giftUrl: string }) {
  return (
    <Host fresh>
      <p className="whitespace-pre-wrap">{thanks}</p>
      {giftUrl ? (
        <a href={giftUrl} target="_blank" rel="noopener noreferrer" className="fan-button mt-3">
          {text.openGift(giftName)}
        </a>
      ) : null}
    </Host>
  );
}

export function FanError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="fan-error">
      {children}
    </p>
  );
}

/** 登記抽獎後看到的內容：沒有禮物可領，改說什麼時候抽 */
export function DrawJoined({ page, thanks }: { page: PublicPage; thanks: string }) {
  const text = fanText(page.locale);
  return (
    <Host fresh>
      <p className="whitespace-pre-wrap">{thanks}</p>
      <p className="mt-2">{text.draw.joined(page.endsAt && deadlineText(page.endsAt, page.locale))}</p>
      {/* 官網上的示範沒有真的活動 */}
      {page.slug ? (
        <p className="mt-2">
          <a href={`/p/${page.slug}/draw`} target="_blank" rel="noopener" className="underline underline-offset-2">
            {text.proof.later}
          </a>
        </p>
      ) : null}
    </Host>
  );
}

export function PageChat({ page, preview, linked }: { page: PublicPage; preview?: PreviewGift; linked?: Linked }) {
  const text = fanText(page.locale);
  const fieldId = useId();
  const end = useRef<HTMLDivElement>(null);
  const latest = useRef<HTMLElement>(null);
  const resultCard = useRef<HTMLDivElement>(null);
  const setLatest = (node: HTMLElement | null) => {
    if (node) latest.current = node;
  };
  const [picks, setPicks] = useState<number[]>([]);
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [website, setWebsite] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<FanErrorCode | null>(null);
  const ready = useReady();
  const [pending, startTransition] = useTransition();
  const [claimed, setClaimed] = useState<Linked | null>(null);
  const [notMe, setNotMe] = useState(false);
  const [byEmail, setByEmail] = useState(false);
  /** 選了 LINE 之後拿到的代碼；預覽不會真的產生 */
  const [invite, setInvite] = useState<LineInvite | "preview" | null>(null);
  const line = page.line && !byEmail;
  const wording = page.draw ? { ask: text.line.drawAsk, submit: text.line.drawSubmit } : { ask: text.line.ask(page.giftName), submit: text.line.submit };
  const from = notMe ? undefined : (claimed ?? linked);

  // 從留言後的私訊過來：領走網址上的一次性代碼，再從網址拿掉，轉傳網址時才不會帶到別人那裡。
  // 由畫面送出而不是打開網址就領，聊天軟體產生連結預覽時才不會先用掉。
  useEffect(() => {
    if (preview) return;
    const url = new URL(window.location.href);
    const token = url.searchParams.get("from");
    if (!token) return;
    // 領完才改網址，而且 state 要傳 null，Next.js 才會跟著更新自己記的網址；否則它處理完領取的回應後會把代碼放回來。
    void claimLinkAction(page.slug, token)
      .then(setClaimed, () => undefined)
      .then(() => {
        url.searchParams.delete("from");
        window.history.replaceState(null, "", url);
      });
  }, [page.slug, preview]);

  const answered = picks.slice(0, page.questions.length);
  const done = answered.length === page.questions.length;
  const result = page.quiz && done ? page.quiz.results[quizResult(page.quiz.scores, answered, page.quiz.results.length)] : undefined;

  // 開始作答就先在背景算好防機器人的題目，送出時才不用等。
  const scope = `entry:${page.slug}`;
  const started = !preview && (picks.length > 0 || page.questions.length === 0);
  useEffect(() => {
    if (started) prepareProof(scope);
  }, [started, scope]);

  // 對話往下長時跟著捲到最新的一句；剛打開頁面時不捲。
  const progress = `${answered.length}:${sentTo ?? ""}:${invite ? "line" : ""}:${line}`;
  const seenProgress = useRef(progress);
  useEffect(() => {
    if (progress === seenProgress.current) return;
    seenProgress.current = progress;
    // 剛按的按鈕已經換掉，把焦點移到新的一段，鍵盤與讀屏使用者才接得下去。
    // 不直接放進輸入框，手機鍵盤才不會突然跳出來蓋住同意說明。
    latest.current?.focus({ preventScroll: true });
    const scroller = end.current?.closest("[data-fan-scroll]");
    const smooth = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    // 剛出現測驗結果時停在結果開頭，不要一路捲到表單，結果才看得到。
    const card = sentTo || invite || byEmail ? null : resultCard.current;
    if (card && scroller) scroller.scrollTo({ top: card.offsetTop - 16, behavior: smooth });
    else if (card) card.scrollIntoView({ block: "start", behavior: smooth });
    else if (scroller) scroller.scrollTo({ top: scroller.scrollHeight, behavior: smooth });
    else end.current?.scrollIntoView({ block: "end", behavior: smooth });
  }, [progress, sentTo, invite, byEmail]);

  // 題目只能用一次，先算好下一題，改完再送就不用等。
  function fail(code: FanErrorCode) {
    setError(code);
    prepareProof(scope);
  }

  function send() {
    setError(null);
    if (preview) {
      setSentTo(email || text.emailPlaceholder);
      preview.onDone?.(answered);
      return;
    }
    startTransition(async () => {
      const result = await takeProof(scope)
        .then((proof) => submitEntryAction({ slug: page.slug, revision: page.revision, picks: answered, email, consent, website, from: from?.ref, proof }))
        .catch(() => ({ ok: false as const, error: "failed" as const }));
      if (result.ok) setSentTo(result.email);
      else fail(result.error);
    });
  }

  function openLine() {
    setError(null);
    if (preview) {
      setInvite("preview");
      preview.onDone?.(answered);
      return;
    }
    startTransition(async () => {
      const result = await takeProof(scope)
        .then((proof) => startLineEntryAction({ slug: page.slug, revision: page.revision, picks: answered, from: from?.ref, proof }))
        .catch(() => ({ ok: false as const, error: "failed" as const }));
      if (result.ok) setInvite(result.invite);
      else fail(result.error);
    });
  }

  const linkedNote = from ? (
    <p className="fan-soft">
      {text.linked(page.organizer, PLATFORM_NAME[from.platform], from.name)}{" "}
      <button type="button" className="fan-link" disabled={pending} onClick={() => setNotMe(true)}>
        {text.notMe}
      </button>
    </p>
  ) : null;
  const dataNote = (detail: string) => (
    <details className="fan-details">
      <summary>{text.consentMore}</summary>
      <p>
        {detail}{" "}
        <a href="/privacy" target="_blank" rel="noopener">
          {text.privacy}
        </a>
      </p>
    </details>
  );
  const outcome = preview && (page.draw ? <DrawJoined page={page} thanks={preview.thanks} /> : <GiftBubble text={text} giftName={page.giftName} thanks={preview.thanks} giftUrl={preview.giftUrl} />);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!preview && !consent) return setError("consent");
    send();
  }

  return (
    <FanShell theme={page.theme} locale={page.locale} organizer={page.organizer} title={page.title} slug={page.slug} preview={Boolean(preview)}>
      <Host>
        <p className="whitespace-pre-wrap">{page.intro}</p>
        {page.draw ? <p className="mt-2">{text.draw.facts(page.giftName, page.draw.winners)}</p> : null}
        {page.endsAt ? <p className="fan-soft mt-2">{text.until(deadlineText(page.endsAt, page.locale))}</p> : null}
        {page.draw ? (
          <details className="fan-details mt-2">
            <summary>{text.draw.rules}</summary>
            <p className="whitespace-pre-wrap">{page.draw.rules}</p>
            <p>{text.proof.notice}</p>
          </details>
        ) : null}
      </Host>

      {page.questions.slice(0, answered.length + 1).map((question, i) => (
        <div key={i} className="contents">
          <Host fresh={i > 0}>
            <p className="whitespace-pre-wrap">{question.prompt}</p>
          </Host>
          {i < answered.length ? (
            <div className="fan-reply fan-in">
              <p className="fan-bubble fan-bubble-me">{question.options[answered[i]]}</p>
              {!sentTo && !invite && !pending ? (
                <button type="button" className="fan-link" onClick={() => setPicks(answered.slice(0, i))}>
                  {text.change}
                </button>
              ) : null}
            </div>
          ) : (
            <div role="group" aria-label={question.prompt} ref={setLatest} tabIndex={-1} className="fan-options fan-stop">
              {question.options.map((option, n) => (
                <button key={n} type="button" className="fan-option" onClick={() => setPicks([...answered, n])}>
                  {option}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}

      {result ? (
        <div ref={resultCard} role="status" className="fan-result fan-in">
          <p className="fan-soft">{text.yourResult}</p>
          <p className="fan-result-title">{result.title}</p>
          <p className="mt-2 whitespace-pre-wrap">{result.body}</p>
        </div>
      ) : null}

      {done ? (
        <Host fresh={page.questions.length > 0}>
          <p id={`${fieldId}-ask`}>{line ? wording.ask : page.draw ? text.draw.askEmail : text.askEmail(page.giftName)}</p>
        </Host>
      ) : null}

      {done && line && !invite ? (
        <div ref={setLatest} role="group" aria-labelledby={`${fieldId}-ask`} tabIndex={-1} className="fan-form fan-in fan-stop">
          {linkedNote}
          {error ? <FanError>{text.errors[error]}</FanError> : null}
          <button type="button" className="fan-button" disabled={pending} onClick={openLine}>
            {pending ? text.line.preparing : wording.submit}
          </button>
          <p className="fan-soft">{text.line.consent(page.organizer)}</p>
          {dataNote(text.line.consentDetail(page.organizer, BRAND.name))}
          <button
            type="button"
            className="fan-link self-start"
            disabled={pending}
            onClick={() => {
              setError(null);
              setByEmail(true);
            }}
          >
            {text.line.useEmail}
          </button>
        </div>
      ) : null}

      {invite === "preview" ? (
        <>
          <p className="fan-aside">{text.previewLine}</p>
          {outcome}
        </>
      ) : invite ? (
        <div role="status" ref={setLatest} tabIndex={-1} className="fan-form fan-in fan-stop">
          <Host>
            <p>{(page.draw ? text.line.drawReady : text.line.ready)(invite.name)}</p>
            <p className="fan-soft mt-2">{text.line.readyHint}</p>
          </Host>
          <LineInviteCard invite={invite} text={text} />
          <button type="button" className="fan-link self-start" onClick={() => setInvite(null)}>
            {text.back}
          </button>
        </div>
      ) : null}

      {done && !line && !sentTo ? (
        <form onSubmit={submit} ref={setLatest} aria-labelledby={`${fieldId}-ask`} tabIndex={-1} className="fan-form fan-in fan-stop">
          <label className="sr-only" htmlFor={`${fieldId}-email`}>
            {text.emailLabel}
          </label>
          <input
            id={`${fieldId}-email`}
            type="email"
            name="email"
            inputMode="email"
            autoComplete="email"
            required={!preview}
            readOnly={pending}
            maxLength={254}
            placeholder={text.emailPlaceholder}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="fan-input"
          />
          {/* 真人看不到這一格，只有自動填表的機器人會填 */}
          <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
            <input type="text" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
          </div>
          <label className="fan-consent">
            <input type="checkbox" checked={consent} disabled={pending} onChange={(e) => setConsent(e.target.checked)} />
            <span>{text.consent(page.organizer)}</span>
          </label>
          {linkedNote}
          {dataNote(text.consentDetail(page.organizer, BRAND.name))}
          {error ? <FanError>{text.errors[error]}</FanError> : null}
          <button type="submit" className="fan-button" disabled={pending || !ready}>
            {pending ? text.sending : page.draw ? text.draw.submit : text.submit}
          </button>
          {page.line ? (
            <button
              type="button"
              className="fan-link self-start"
              disabled={pending}
              onClick={() => {
                setError(null);
                setByEmail(false);
              }}
            >
              {text.line.useLine}
            </button>
          ) : null}
        </form>
      ) : null}

      {sentTo ? (
        <>
          <div className="fan-reply fan-in">
            <p className="fan-bubble fan-bubble-me">{sentTo}</p>
          </div>
          {preview ? (
            <>
              <p className="fan-aside">{text.previewSent}</p>
              {outcome}
            </>
          ) : (
            <>
              <div role="status" ref={setLatest} tabIndex={-1} className="fan-stop">
                <Host fresh>
                  <p>{page.draw ? text.draw.sent(sentTo) : text.sent(sentTo)}</p>
                  <p className="fan-soft mt-2">{text.sentHint}</p>
                </Host>
              </div>
              {error ? <FanError>{text.errors[error]}</FanError> : null}
              <div className="flex flex-wrap gap-x-5 gap-y-1">
                <button type="button" className="fan-link" onClick={send} disabled={pending}>
                  {pending ? text.sending : text.resend}
                </button>
                <button
                  type="button"
                  className="fan-link"
                  onClick={() => {
                    setSentTo(null);
                    setConsent(false); // 同意是針對剛剛那個信箱，換一個要重新勾
                    setError(null);
                  }}
                >
                  {text.otherEmail}
                </button>
              </div>
            </>
          )}
        </>
      ) : null}
      <div ref={end} />
    </FanShell>
  );
}
