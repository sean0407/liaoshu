"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState, useTransition } from "react";
import { audienceAction, sendBroadcastAction, testNewsletterAction, type Audience } from "@/app/actions/broadcasts";
import { t } from "@/i18n/app";
import { BROADCAST_MAX, quotaLeft } from "@/lib/broadcast/types";

const text = t.broadcasts;

type Props = {
  channels: { id: string; name: string }[];
  tags: string[];
  pages: { id: string; title: string; url: string }[];
  initialTag: string;
  /** 可以寄電子報時才有 */
  mail: { replyTo: string; address: string; paused: "bounced" | "complained" | null } | null;
};
const MAIL = "email";
const EMPTY = { subject: "", body: "", button: "", buttonTitle: "", buttonUrl: "" };

/** 寫一則 LINE 消息或電子報：選對象時就看得到人數和額度，確認後才送出 */
export function BroadcastForm({ channels, tags, pages, initialTag, mail }: Props) {
  const router = useRouter();
  const id = useId();
  const [channelId, setChannelId] = useState(channels[0]?.id ?? MAIL);
  const [tag, setTag] = useState(initialTag);
  const [draft, setDraft] = useState(EMPTY);
  const [address, setAddress] = useState(mail?.address ?? "");
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [testing, startTest] = useTransition();
  const [audience, setAudience] = useState<{ key: string; value: Audience } | null>(null);
  const [round, setRound] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // 同一則消息固定用同一個編號，斷線後再按一次不會多送
  const sendId = useRef<string | null>(null);
  const sent = useRef(false);

  const byMail = channelId === MAIL;
  const paused = byMail ? (mail?.paused ?? null) : null;
  const key = `${channelId}:${tag}:${round}`;
  useEffect(() => {
    let current = true;
    audienceAction({ channelId: byMail ? null : channelId, tag })
      .catch(() => ({ error: text.errors.count }))
      .then((value) => current && setAudience({ key, value }));
    return () => {
      current = false;
    };
  }, [channelId, byMail, tag, key]);
  const known = audience?.key === key ? audience.value : null;

  // 送出後換到紀錄頁，這一頁會被 Next.js 藏起來保留；下次打開要是空白的。
  useLayoutEffect(
    () => () => {
      if (!sent.current) return;
      sent.current = false;
      sendId.current = null;
      setDraft(EMPTY);
      setError(null);
      setTest(null);
      setRound((n) => n + 1);
    },
    [],
  );

  const set = (patch: Partial<typeof EMPTY>) => {
    // 內容改過就是另一則消息
    sendId.current = null;
    setDraft((d) => ({ ...d, ...patch }));
  };
  const max = byMail ? BROADCAST_MAX.email : BROADCAST_MAX.text;
  const page = pages.find((p) => p.id === draft.button);
  const button = draft.button ? { title: draft.buttonTitle.trim(), url: page ? page.url : draft.buttonUrl.trim() } : null;
  const count = known && "count" in known ? known.count : 0;
  const quota = known && "count" in known ? known.quota : undefined;
  const left = quota ? quotaLeft(quota) : null;
  const short = left !== null && left < count;
  const quotaNote = byMail
    ? left === null
      ? ""
      : short
        ? text.emailShort(left)
        : text.emailQuota(left)
    : !quota
      ? text.quotaUnknown
      : left === null
        ? text.quotaFree
        : short
          ? text.quotaShort(left)
          : text.quota(count, left);

  function problem(): string | null {
    if (byMail && !draft.subject.trim()) return text.errors.subject;
    if (!draft.body.trim()) return text.errors.text;
    if (button && !(button.title && /^https?:\/\/./i.test(button.url))) return text.errors.button;
    if (byMail && !address.trim()) return text.errors.address;
    return null;
  }

  function sendTest() {
    const wrong = problem();
    if (wrong) return setTest({ ok: false, message: wrong });
    setTest(null);
    startTest(async () => {
      const result = await testNewsletterAction({ subject: draft.subject, body: draft.body, button, address }).catch(() => ({ error: text.errors.test }));
      setTest("ok" in result ? { ok: true, message: text.testSent(mail!.replyTo) } : { ok: false, message: result.error });
    });
  }

  function send() {
    const wrong = problem();
    if (wrong) return setError(wrong);
    if (!window.confirm(byMail ? text.confirmEmail(count) : text.confirm(count, channels.find((c) => c.id === channelId)!.name))) return;
    setError(null);
    sendId.current ??= crypto.randomUUID();
    const common = { id: sendId.current, tag, body: draft.body, button, expected: count };
    const input = byMail ? { kind: "email" as const, ...common, subject: draft.subject, address } : { kind: "line" as const, ...common, channelId };
    startTransition(async () => {
      const result = await sendBroadcastAction(input).catch(() => ({ error: text.errors.failed, recount: false }));
      if ("ok" in result) {
        sent.current = true;
        // 包在 transition 裡，換頁完成前按鈕維持停用
        startTransition(() => router.push("/app/broadcasts?done=sent"));
        return;
      }
      setError(result.error);
      if (result.recount) setRound((n) => n + 1);
    });
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="panel min-w-0 space-y-5 p-4 sm:p-5">
        {channels.length + (mail ? 1 : 0) > 1 ? (
          <div>
            <label className="label" htmlFor={`${id}-channel`}>
              {text.kind}
            </label>
            <select
              id={`${id}-channel`}
              className="field"
              value={channelId}
              onChange={(e) => {
                sendId.current = null;
                setChannelId(e.target.value);
              }}
            >
              {channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {text.line(c.name)}
                </option>
              ))}
              {mail ? <option value={MAIL}>{text.email}</option> : null}
            </select>
          </div>
        ) : null}
        <div>
          <label className="label" htmlFor={`${id}-tag`}>
            {text.to}
          </label>
          <select
            id={`${id}-tag`}
            className="field"
            value={tag}
            onChange={(e) => {
              sendId.current = null;
              setTag(e.target.value);
            }}
          >
            <option value="">{byMail ? text.everyoneEmail : text.everyone}</option>
            {tags.map((name) => (
              <option key={name} value={name}>
                {text.audience(name)}
              </option>
            ))}
          </select>
        </div>
        {byMail ? (
          <div>
            <label className="label" htmlFor={`${id}-subject`}>
              {text.subject}
            </label>
            <input id={`${id}-subject`} className="field" maxLength={BROADCAST_MAX.subject} placeholder={text.subjectPlaceholder} value={draft.subject} onChange={(e) => set({ subject: e.target.value })} />
          </div>
        ) : null}
        <div>
          <label className="label" htmlFor={`${id}-body`}>
            {text.message}
          </label>
          <textarea
            id={`${id}-body`}
            className="field"
            rows={byMail ? 12 : 6}
            maxLength={max}
            placeholder={byMail ? text.emailPlaceholder : text.messagePlaceholder}
            aria-describedby={`${id}-body-hint`}
            value={draft.body}
            onChange={(e) => set({ body: e.target.value })}
          />
          <p id={`${id}-body-hint`} className="hint">
            {text.messageHint(draft.body.length, max)}
          </p>
        </div>
        <div>
          <label className="label" htmlFor={`${id}-button`}>
            {text.button}
          </label>
          <select
            id={`${id}-button`}
            className="field"
            value={draft.button}
            onChange={(e) => {
              const own = [text.buttonDefault, text.buttonDefaultLink, ""].includes(draft.buttonTitle);
              set({ button: e.target.value, ...(own ? { buttonTitle: e.target.value === "custom" ? text.buttonDefaultLink : text.buttonDefault } : {}) });
            }}
          >
            <option value="">{text.noButton}</option>
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {text.pageButton(p.title)}
              </option>
            ))}
            <option value="custom">{text.customButton}</option>
          </select>
        </div>
        {draft.button ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor={`${id}-title`}>
                {text.buttonTitle}
              </label>
              <input id={`${id}-title`} className="field" maxLength={BROADCAST_MAX.button} value={draft.buttonTitle} onChange={(e) => set({ buttonTitle: e.target.value })} />
            </div>
            {page ? null : (
              <div>
                <label className="label" htmlFor={`${id}-url`}>
                  {text.buttonUrl}
                </label>
                <input id={`${id}-url`} type="url" inputMode="url" className="field" placeholder="https://" value={draft.buttonUrl} onChange={(e) => set({ buttonUrl: e.target.value })} />
              </div>
            )}
          </div>
        ) : null}
        {byMail && mail ? (
          <div>
            <label className="label" htmlFor={`${id}-address`}>
              {text.address}
            </label>
            <input id={`${id}-address`} className="field" maxLength={BROADCAST_MAX.address} autoComplete="street-address" aria-describedby={`${id}-address-hint`} value={address} onChange={(e) => (set({}), setAddress(e.target.value))} />
            <p id={`${id}-address-hint`} className="hint">
              {text.addressHint}
            </p>
            <p className="hint mt-3 [overflow-wrap:anywhere]">
              {text.replyTo(mail.replyTo)}
              {text.unsubscribeNote}
            </p>
          </div>
        ) : null}
      </div>

      <div className="min-w-0 space-y-4 lg:sticky lg:top-6">
        <section className="panel p-4 sm:p-5">
          <h2 className="section-title">{text.preview}</h2>
          {draft.body.trim() ? (
            byMail ? (
              <div className="mt-3 [overflow-wrap:anywhere]">
                {draft.subject.trim() ? <p className="font-medium">{draft.subject}</p> : null}
                <p className="mt-2 max-h-80 overflow-y-auto whitespace-pre-wrap text-[0.93rem]">{draft.body}</p>
                {button ? <span className="btn btn-primary pointer-events-none mt-3 max-w-full">{button.title || text.buttonDefault}</span> : null}
              </div>
            ) : (
            <div className="mt-3 max-w-[17rem] space-y-1.5">
              <div className="bubble bubble-in !max-w-full">{draft.body}</div>
              {button ? <span className="bubble-button [overflow-wrap:anywhere]">{button.title || text.buttonDefault}</span> : null}
            </div>
            )
          ) : (
            <p className="muted mt-2">{text.previewEmpty}</p>
          )}
          {byMail ? (
            <>
              <button type="button" className="btn mt-4" disabled={testing} onClick={sendTest}>
                {testing ? text.testing : text.test}
              </button>
              {test ? (
                <p role={test.ok ? "status" : "alert"} className={`mt-2 text-[0.88rem] [overflow-wrap:anywhere] ${test.ok ? "" : "text-alert"}`}>
                  {test.message}
                </p>
              ) : null}
            </>
          ) : null}
        </section>
        <section className="panel p-4 sm:p-5">
          <div role="status">
            {paused ? (
              <>
                <p className="font-medium">{text.paused}</p>
                <p className="muted mt-1">{text.pausedBody[paused]}</p>
              </>
            ) : !known ? (
              <p className="muted">{text.counting}</p>
            ) : "error" in known ? (
              <p className="text-alert">{known.error}</p>
            ) : count === 0 ? (
              <p>{text.none}</p>
            ) : (
              <>
                <p className="font-medium">{text.count(count)}</p>
                <p className={short ? "text-alert mt-1" : "muted mt-1"}>{quotaNote}</p>
              </>
            )}
          </div>
          {error ? (
            <p role="alert" className="notice notice-error mt-3">
              {error}
            </p>
          ) : null}
          <button type="button" className="btn btn-primary mt-4 w-full" disabled={pending || count === 0 || short || paused !== null} onClick={send}>
            {pending ? text.sending : count > 0 ? text.send(count) : text.sendNone}
          </button>
        </section>
      </div>
    </div>
  );
}
