"use client";

import Link from "next/link";
import { useRef, useState, useTransition, type ReactNode } from "react";
import { checkLineAction, connectLineAction } from "@/app/actions/line";
import { t } from "@/i18n/app";
import type { LineResult } from "@/lib/line/connect";
import { useReady } from "@/lib/use-ready";

const text = t.line;

type Existing = { id: string; name: string; problem: string | null };

const isId = (value: string) => /^\d{10}$/.test(value);
const isSecret = (value: string) => /^[0-9a-f]{32}$/i.test(value);

/** 照著 LINE 後台畫的示意圖：左邊是選單，右邊是要按的地方 */
function Picture({ menu, children }: { menu: string; children: ReactNode }) {
  return (
    <div className="line-pic" role="img" aria-label={text.picture(menu)}>
      <div className="line-pic-menu">
        {["帳號設定", "回應設定", "Messaging API"].map((name) => (
          <span key={name} data-on={name === menu ? "" : undefined}>
            {name}
          </span>
        ))}
      </div>
      <div className="line-pic-body">{children}</div>
    </div>
  );
}

const Toggle = ({ label, on }: { label: string; on: boolean }) => (
  <span className="line-pic-row">
    {label}
    <span className="line-pic-toggle" data-on={on ? "" : undefined} />
  </span>
);

const PICTURES = [
  <Picture key="api" menu="Messaging API">
    <span className="line-pic-button">啟用 Messaging API</span>
  </Picture>,
  <Picture key="reply" menu="回應設定">
    <Toggle label="Webhook" on />
    <Toggle label="自動回應訊息" on={false} />
  </Picture>,
  <Picture key="codes" menu="Messaging API">
    <span className="line-pic-row">
      Channel ID <b>1234567890</b>
    </span>
    <span className="line-pic-row">
      Channel secret <b>3f9a…c21d</b>
    </span>
  </Picture>,
];

/** 連結 LINE 官方帳號：一次只看一步；兩組代碼貼齊了就自動檢查 */
export function LineSetupForm({ channel }: { channel: Existing | null }) {
  const ready = useReady();
  const [result, setResult] = useState<LineResult | null>(null);
  const [relink, setRelink] = useState(false);
  const [step, setStep] = useState(0);
  const [codes, setCodes] = useState({ channelId: "", secret: "" });
  const [pending, start] = useTransition();
  const heading = useRef<HTMLHeadingElement>(null);
  /** 自動檢查過的那一組，同一組不重複送 */
  const tried = useRef("");
  const run = (task: () => Promise<LineResult>) => start(async () => setResult(await task().catch(() => ({ ok: false as const, problem: text.problems.save }))));

  const setup = result?.ok ? result.setup : null;
  const id = setup?.id ?? channel?.id;
  const name = setup?.name ?? channel?.name ?? "";
  const showForm = !id || relink;

  function go(to: number) {
    setStep(to);
    setTimeout(() => heading.current?.focus({ preventScroll: true }));
  }

  function connect({ channelId, secret }: typeof codes) {
    tried.current = `${channelId} ${secret}`;
    run(async () => {
      const next = await connectLineAction(channelId, secret);
      if (next.ok) {
        setRelink(false);
        setCodes({ channelId: "", secret: "" });
      }
      return next;
    });
  }

  function write(field: keyof typeof codes, raw: string) {
    const value = raw.trim();
    // 貼錯格時，看得出是哪一組就放到對的那一格；一個字一個字打的不換格
    const pasted = raw.length - codes[field].length > 1;
    const to = !pasted ? field : isSecret(value) ? "secret" : isId(value) ? "channelId" : field;
    const next = { ...codes, [to]: to === field ? raw : value };
    setCodes(next);
    const clean = { channelId: next.channelId.trim(), secret: next.secret.trim() };
    if (!pending && isId(clean.channelId) && isSecret(clean.secret) && tried.current !== `${clean.channelId} ${clean.secret}`) connect(clean);
  }

  return (
    <div className="grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-5">
      {result && !result.ok ? (
        <p role="alert" className="notice notice-error">
          {result.problem}
        </p>
      ) : null}

      {id && !relink ? (
        <section className="panel p-5" aria-live="polite">
          {setup?.otherTool ? (
            <>
              <h2 className="section-title">{text.otherTool(setup.otherTool)}</h2>
              <p className="muted mt-1">{text.otherToolBody}</p>
              <button type="button" className="btn btn-primary mt-4" disabled={pending} onClick={() => run(() => checkLineAction(id, setup.otherTool))}>
                {pending ? text.checking : text.replace}
              </button>
            </>
          ) : setup ? (
            <>
              <h2 className="section-title">{setup.checks.every((c) => !c.problem) ? text.connected(name) : text.almost(name)}</h2>
              <ul className="mt-3 space-y-3">
                {setup.checks.map((check) => (
                  <li key={check.step}>
                    <p className={`status ${check.problem ? "status-alert" : "status-on"}`}>{text.checks[check.step](!check.problem)}</p>
                    {check.problem ? <p className="mt-0.5 text-[0.93rem]">{check.problem}</p> : null}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <h2 className="section-title">{channel?.problem ? text.almost(name) : text.connected(name)}</h2>
              {channel?.problem ? <p className="mt-1">{channel.problem}</p> : null}
            </>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            {setup && !setup.otherTool && setup.checks.every((c) => !c.problem) ? (
              <Link href="/app/inbox" className="btn btn-primary">
                {text.openInbox}
              </Link>
            ) : (
              <button type="button" className="btn" disabled={pending} onClick={() => run(() => checkLineAction(id, null))}>
                {pending ? text.checking : text.recheck}
              </button>
            )}
            <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => (setStep(2), setRelink(true))}>
              {text.relink}
            </button>
          </div>
        </section>
      ) : null}

      {showForm ? (
        <section className="panel p-5 sm:p-7">
          <ol className="flex gap-2">
            {text.steps.map((one, i) => (
              <li key={one.title}>
                <button type="button" className="step-dot" aria-current={i === step ? "step" : undefined} aria-label={`${i + 1}. ${one.title}`} disabled={!ready} onClick={() => go(i)}>
                  {i + 1}
                </button>
              </li>
            ))}
          </ol>
          <h2 ref={heading} tabIndex={-1} className="h-display mt-4 text-[1.4rem] text-balance outline-none">
            {text.steps[step].title}
          </h2>
          <div className="mt-4">{PICTURES[step]}</div>
          {"note" in text.steps[step] ? <p className="muted mt-3 text-[0.93rem]">{text.steps[step].note}</p> : null}

          <form
            hidden={step !== 2}
            className="mt-4 space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              connect({ channelId: codes.channelId.trim(), secret: codes.secret.trim() });
            }}
          >
            <div>
              <label className="label" htmlFor="line-channel-id">
                {text.channelId}
              </label>
              <input id="line-channel-id" className="field" required inputMode="numeric" autoComplete="off" maxLength={200} value={codes.channelId} onChange={(event) => write("channelId", event.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="line-secret">
                {text.secret}
              </label>
              <input id="line-secret" type="password" className="field" required autoComplete="off" maxLength={400} aria-describedby="line-secret-hint" value={codes.secret} onChange={(event) => write("secret", event.target.value)} />
              <p id="line-secret-hint" className="hint">
                {text.secretHint}
              </p>
            </div>
            <button type="submit" className="btn btn-primary" disabled={pending || !ready}>
              {pending ? text.checking : text.submit}
            </button>
          </form>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            {step < 2 ? (
              <button type="button" className="btn btn-primary" disabled={!ready} onClick={() => go(step + 1)}>
                {text.next}
              </button>
            ) : null}
            <a href="https://manager.line.biz/" target="_blank" rel="noopener noreferrer" className="btn">
              {text.openManager}
            </a>
          </div>
        </section>
      ) : null}
    </div>
  );
}
