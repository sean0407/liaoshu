"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState, useTransition } from "react";
import { audienceAction, sendBroadcastAction, testNewsletterAction, type Audience } from "@/app/actions/broadcasts";
import { BubbleText } from "@/components/chat-edit";
import { Slot } from "@/components/slot";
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
const SHOWN_TAGS = 8;
const EMPTY = { subject: "", body: "", button: "", buttonTitle: "", buttonUrl: "" };

/** 寫一則 LINE 消息或電子報：選對象時就看得到人數和額度，確認後才送出 */
export function BroadcastForm({ channels, tags, pages, initialTag, mail }: Props) {
  const router = useRouter();
  const id = useId();
  const [channelId, setChannelId] = useState(channels[0]?.id ?? MAIL);
  const [tag, setTag] = useState(initialTag);
  const [tagsOpen, setTagsOpen] = useState(false);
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

  const kinds = [...channels.map((c) => ({ value: c.id, label: text.line(c.name) })), ...(mail ? [{ value: MAIL, label: text.email }] : [])];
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

  // 收起來時順序不變；選的標籤不在前幾個才放到最後一格
  const chips = tagsOpen || !tag || tags.indexOf(tag) < SHOWN_TAGS ? (tagsOpen ? tags : tags.slice(0, SHOWN_TAGS)) : [...tags.slice(0, SHOWN_TAGS - 1), tag];
  const buttonPicker = (shown: string) => (
    <Slot
      label={text.button}
      value={draft.button}
      text={shown}
      options={[...pages.map((p) => ({ value: p.id, label: text.pageButton(p.title) })), { value: "custom", label: text.customButton }, { value: "", label: text.noButton }]}
      onPick={(value) => {
        const own = [text.buttonDefault, text.buttonDefaultLink, ""].includes(draft.buttonTitle);
        set({ button: value, ...(own ? { buttonTitle: value === "custom" ? text.buttonDefaultLink : text.buttonDefault } : {}) });
      }}
    />
  );
  const buttonFields = draft.button ? (
    <>
      <input aria-label={text.buttonTitle} className={byMail ? "btn btn-primary letter-button" : "bubble-button"} maxLength={BROADCAST_MAX.button} value={draft.buttonTitle} placeholder={text.buttonTitle} onChange={(e) => set({ buttonTitle: e.target.value })} />
      {page ? null : <input aria-label={text.buttonUrl} type="url" inputMode="url" className="field" placeholder="https://" value={draft.buttonUrl} onChange={(e) => set({ buttonUrl: e.target.value })} />}
      <p className="chat-note max-w-full">{buttonPicker(page ? text.pageButton(page.title) : text.customButton)}</p>
    </>
  ) : (
    <p>{buttonPicker(text.addButton)}</p>
  );

  return (
    <div className="max-w-[34rem] space-y-6">
      <div>
        <p className="sentence-sm">
          用
          {kinds.length > 1 ? (
            <Slot
              label={text.kind}
              value={channelId}
              text={kinds.find((k) => k.value === channelId)!.label}
              options={kinds}
              onPick={(value) => {
                sendId.current = null;
                setChannelId(value);
              }}
            />
          ) : (
            ` ${kinds[0].label} `
          )}
          傳給
        </p>
        <div role="group" aria-label={text.to} className="mt-3 flex flex-wrap gap-2">
          {["", ...chips].map((name) => (
            <button
              key={name}
              type="button"
              className="pick-chip"
              aria-pressed={tag === name}
              onClick={() => {
                sendId.current = null;
                setTag(name);
              }}
            >
              {name || (byMail ? text.everyoneEmail : text.everyone)}
            </button>
          ))}
          {tags.length > chips.length ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={(event) => {
              // 按鈕按完會消失，焦點移到新出現的第一個標籤
              const group = event.currentTarget.parentElement;
              const next = chips.length + 1;
              setTagsOpen(true);
              requestAnimationFrame(() => group?.querySelectorAll<HTMLElement>(".pick-chip")[next]?.focus());
            }}>
              {text.moreTags(tags.length - chips.length)}
            </button>
          ) : null}
        </div>
        <div role="status" className="mt-3 min-h-12">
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
              <p className={short ? "text-alert" : "muted text-[0.9rem]"}>{quotaNote}</p>
            </>
          )}
        </div>
      </div>

      {byMail && mail ? (
        <div className="letter">
          <input aria-label={text.subject} className="letter-subject" maxLength={BROADCAST_MAX.subject} placeholder={text.subjectPlaceholder} value={draft.subject} onChange={(e) => set({ subject: e.target.value })} />
          <textarea aria-label={text.message} className="letter-body" rows={9} maxLength={max} placeholder={text.emailPlaceholder} value={draft.body} onChange={(e) => set({ body: e.target.value })} />
          <div className="space-y-2">{buttonFields}</div>
          <div className="border-line-soft mt-5 border-t pt-4">
            <label className="label" htmlFor={`${id}-address`}>
              {text.address}
            </label>
            <input id={`${id}-address`} className="field" maxLength={BROADCAST_MAX.address} autoComplete="street-address" aria-describedby={`${id}-address-hint`} value={address} onChange={(e) => (set({}), setAddress(e.target.value))} />
            <p id={`${id}-address-hint`} className="hint">
              {text.addressHint}
            </p>
            <p className="faint mt-2 text-[0.86rem] [overflow-wrap:anywhere]">
              <span className="underline">{text.unsubscribe}</span>　{text.replyTo(mail.replyTo)}
            </p>
          </div>
        </div>
      ) : (
        <div className="chat-edit">
          <div className="chat-turn">
            <BubbleText label={text.message} max={max} value={draft.body} placeholder={text.messagePlaceholder} onChange={(body) => set({ body })} />
            {buttonFields}
          </div>
        </div>
      )}

      <div className="save-bar">
        {error ? (
          <p role="alert" className="notice notice-error basis-full">
            {error}
          </p>
        ) : null}
        {test ? (
          <p role={test.ok ? "status" : "alert"} className={`notice basis-full [overflow-wrap:anywhere] ${test.ok ? "notice-info" : "notice-error"}`}>
            {test.message}
          </p>
        ) : null}
        <button type="button" className="btn btn-primary" disabled={pending || count === 0 || short || paused !== null} onClick={send}>
          {pending ? text.sending : count > 0 ? text.send(count) : text.sendNone}
        </button>
        {byMail ? (
          <button type="button" className="btn" disabled={testing} onClick={sendTest}>
            {testing ? text.testing : text.test}
          </button>
        ) : null}
        {draft.body.length > max * 0.8 ? <span className="muted text-[0.86rem]">{text.messageHint(draft.body.length, max)}</span> : null}
      </div>
    </div>
  );
}
