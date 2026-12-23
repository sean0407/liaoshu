"use client";

import { useEffect, useId, useState, useSyncExternalStore, useTransition, type FormEvent } from "react";
import { changeFanDataAction, loadFanDataAction, requestFanLinkAction } from "@/app/actions/fan-data";
import { fanText } from "@/i18n/fan";
import { PLATFORM_NAME } from "@/lib/platforms";
import { deadlineText } from "@/lib/pages/deadline";
import type { FanChange, FanRecord } from "@/lib/fan-data";
import type { PageLocale } from "@/lib/pages/types";

type Text = ReturnType<typeof fanText>["mine"];

function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

export function MyData({ locale }: { locale: PageLocale }) {
  const token = useSyncExternalStore(
    subscribe,
    () => window.location.hash.slice(1),
    () => null,
  );
  const text = fanText(locale);
  if (token === null) {
    return (
      <p className="muted mt-3">
        {text.loading}
        <noscript> {text.needScript}</noscript>
      </p>
    );
  }
  return token ? <Records key={token} token={token} locale={locale} /> : <AskLink locale={locale} />;
}

function AskLink({ locale }: { locale: PageLocale }) {
  const { mine: text, ...common } = fanText(locale);
  const id = useId();
  const [state, setState] = useState<Awaited<ReturnType<typeof requestFanLinkAction>> | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "");
    startTransition(async () => setState(await requestFanLinkAction(email, locale).catch(() => ({ ok: false as const, error: "failed" as const }))));
  }

  return (
    <>
      <p className="mt-3">{text.ask}</p>
      <form onSubmit={submit} className="mt-5">
        <label className="label" htmlFor={id}>
          {common.emailLabel}
        </label>
        <div className="flex flex-wrap gap-3">
          <input id={id} name="email" type="email" inputMode="email" autoComplete="email" required maxLength={254} placeholder={common.emailPlaceholder} className="field min-w-0 flex-[1_1_14rem]" />
          <button type="submit" className="btn btn-primary" disabled={pending}>
            {pending ? text.sending : text.send}
          </button>
        </div>
      </form>
      {state ? (
        <p role={state.ok ? "status" : "alert"} className={`notice mt-4 [overflow-wrap:anywhere] ${state.ok ? "notice-info" : "notice-error"}`}>
          {state.ok ? text.sent(state.email) : text[state.error]}
        </p>
      ) : null}
      <p className="muted mt-6">{text.askLine}</p>
    </>
  );
}

function Records({ token, locale }: { token: string; locale: PageLocale }) {
  const { mine: text, loading } = fanText(locale);
  const [state, setState] = useState<Awaited<ReturnType<typeof loadFanDataAction>> | null>(null);
  useEffect(() => {
    let current = true;
    void loadFanDataAction(token)
      .catch(() => ({ ok: false as const, error: "failed" as const }))
      .then((result) => current && setState(result));
    return () => void (current = false);
  }, [token]);

  if (!state) return <p className="muted mt-3">{loading}</p>;
  if (!state.ok || state.records.length === 0) {
    return (
      <>
        <p role={state.ok ? "status" : "alert"} className="mt-3">
          {state.ok ? text.empty : text[state.error]}
        </p>
        {state.ok ? null : (
          <button type="button" className="btn btn-primary mt-5" onClick={() => (window.location.hash = "")}>
            {text.again}
          </button>
        )}
      </>
    );
  }
  return (
    <>
      <p className="muted mt-3">{text.intro}</p>
      {state.records.map((record) => (
        <Organizer key={record.workspace} record={record} token={token} locale={locale} text={text} />
      ))}
    </>
  );
}

function Organizer({ record, token, locale, text }: { record: FanRecord; token: string; locale: PageLocale; text: Text }) {
  const id = useId();
  const [name, setName] = useState(record.name ?? "");
  const [gone, setGone] = useState(false);
  const [stopped, setStopped] = useState(record.points.every((point) => point.stopped));
  const [note, setNote] = useState<{ ok: boolean; body: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function change(what: FanChange, done: () => void) {
    setNote(null);
    startTransition(async () => {
      const result = await changeFanDataAction({ token, workspace: record.workspace, change: what }).catch(() => "failed" as const);
      if (result === "done") done();
      else setNote({ ok: false, body: text[result] });
    });
  }

  if (gone) {
    return (
      <p role="status" className="notice notice-info mt-6 [overflow-wrap:anywhere]">
        {text.removed(record.organizer)}
      </p>
    );
  }
  const heading = "mt-5 font-medium";
  const tags = [...new Set([...record.tags, ...record.accounts.flatMap((account) => account.tags)])];
  return (
    <section className="panel mt-6 p-4 [overflow-wrap:anywhere] sm:p-5" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="section-title">
        {record.organizer}
      </h2>

      {record.person ? (
        <form
          className="mt-4"
          onSubmit={(event) => {
            event.preventDefault();
            change({ kind: "rename", name }, () => setNote({ ok: true, body: text.saved }));
          }}
        >
          <label className="label" htmlFor={`${id}-name`}>
            {text.name}
          </label>
          <div className="flex gap-3">
            <input id={`${id}-name`} className="field min-w-0 flex-1" maxLength={80} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} />
            <button type="submit" className="btn" disabled={pending}>
              {text.saveName}
            </button>
          </div>
        </form>
      ) : null}

      {record.points.length > 0 ? (
        <>
          <h3 className={heading}>{text.reach}</h3>
          <ul>
            {record.points.map((point, i) => (
              <li key={i}>
                {point.kind === "line" ? "LINE" : point.value}
                {point.stopped || stopped ? <span className="muted">（{text.stopped}）</span> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {record.accounts.length > 0 ? (
        <>
          <h3 className={heading}>{text.accounts}</h3>
          <ul className="space-y-1">
            {record.accounts.map((account, i) => (
              <li key={i}>
                {[PLATFORM_NAME[account.platform], account.name].filter(Boolean).join(" ")} <span className="muted">{text.messages(account.messages)}</span>
                {details(account, text).map((line) => (
                  <span key={line} className="block text-[0.93rem]">
                    {line}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {tags.length > 0 ? (
        <>
          <h3 className={heading}>{text.tags}</h3>
          <p>{tags.join("、")}</p>
        </>
      ) : null}

      {record.entries.length > 0 ? (
        <>
          <h3 className={heading}>{text.entries}</h3>
          <ul className="space-y-3">
            {record.entries.map((entry, i) => (
              <li key={i}>
                {entry.title}
                <span className="muted block text-[0.87rem]">
                  {deadlineText(entry.at, locale)}
                  {entry.confirmed ? "" : `（${text.pending}）`}
                </span>
                {entry.answers.map((answer, n) => (
                  <span key={n} className="block text-[0.93rem]">
                    <span className="muted">{answer.question}</span> {answer.answer}
                  </span>
                ))}
                <details className="text-[0.87rem]">
                  <summary className="muted w-fit cursor-pointer underline underline-offset-2">{text.consent}</summary>
                  <p className="mt-1 whitespace-pre-wrap">{entry.consent}</p>
                </details>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {note ? (
        <p role={note.ok ? "status" : "alert"} className={`notice mt-4 ${note.ok ? "notice-info" : "notice-error"}`}>
          {note.body}
        </p>
      ) : null}
      <div className="mt-5 flex flex-wrap gap-3">
        <button type="button" className="btn" onClick={() => download(record, locale, text)}>
          {text.download}
        </button>
        {record.points.length > 0 && !stopped ? (
          <button
            type="button"
            className="btn"
            disabled={pending}
            onClick={() => {
              if (!window.confirm(text.stopConfirm(record.organizer))) return;
              change({ kind: "stop" }, () => {
                setStopped(true);
                setNote({ ok: true, body: text.stopDone });
              });
            }}
          >
            {text.stop}
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-danger"
          disabled={pending}
          onClick={() => {
            if (window.confirm(text.removeConfirm(record.organizer))) change({ kind: "erase" }, () => setGone(true));
          }}
        >
          {pending ? text.working : text.remove}
        </button>
      </div>
    </section>
  );
}

const details = (account: FanRecord["accounts"][number], text: Text) => [
  ...(account.email ? [`Email：${account.email}`] : []),
  ...(account.phone ? [`${text.phone}：${account.phone}`] : []),
  ...Object.entries(account.fields).map(([key, value]) => `${key}：${String(value)}`),
];

/** 存成看得懂的文字檔，包含最近 200 則對話 */
function download(record: FanRecord, locale: PageLocale, text: Text) {
  const lines = [
    record.organizer,
    "",
    `${text.name}：${record.name ?? ""}`,
    ...record.points.map((point) => `${text.reach}：${point.kind === "line" ? "LINE" : point.value}${point.stopped ? `（${text.stopped}）` : ""}`),
    `${text.tags}：${[...record.tags, ...record.accounts.flatMap((account) => account.tags)].join("、")}`,
    ...record.accounts.flatMap((account) => ["", `${text.accounts}：${PLATFORM_NAME[account.platform]} ${account.name ?? ""}`, ...details(account, text)]),
    ...record.entries.flatMap((entry) => ["", `${text.entries}：${entry.title}`, deadlineText(entry.at, locale), ...entry.answers.map((answer) => `${answer.question} ${answer.answer}`), `${text.consent}：${entry.consent}`]),
    ...(record.messages.length > 0 ? [""] : []),
    ...record.messages.map((message) => `${deadlineText(message.at, locale)} ${message.mine ? text.fan : record.organizer}：${message.body ?? ""}`),
  ];
  const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: `${text.title}.txt` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
