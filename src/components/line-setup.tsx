"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { checkLineAction, connectLineAction } from "@/app/actions/line";
import { t } from "@/i18n/app";
import type { LineResult } from "@/lib/line/connect";
import { useReady } from "@/lib/use-ready";

const text = t.line;

type Existing = { id: string; name: string; problem: string | null };

/** 連結 LINE 官方帳號：三個步驟、貼代碼、檢查結果都在同一頁 */
export function LineSetupForm({ channel }: { channel: Existing | null }) {
  const ready = useReady();
  const [result, setResult] = useState<LineResult | null>(null);
  const [relink, setRelink] = useState(false);
  const [pending, start] = useTransition();
  const run = (task: () => Promise<LineResult>) => start(async () => setResult(await task().catch(() => ({ ok: false as const, problem: text.problems.save }))));

  const setup = result?.ok ? result.setup : null;
  const id = setup?.id ?? channel?.id;
  const name = setup?.name ?? channel?.name ?? "";
  const showForm = !id || relink;

  return (
    <div className="grid max-w-2xl gap-5">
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
            <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => setRelink(true)}>
              {text.relink}
            </button>
          </div>
        </section>
      ) : null}

      {showForm ? (
        <form
          className="panel p-5"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            run(async () => {
              const next = await connectLineAction(String(data.get("channelId") ?? ""), String(data.get("secret") ?? ""));
              if (next.ok) setRelink(false);
              return next;
            });
          }}
        >
          <ol className="space-y-6">
            {text.steps.map((step, index) => (
              <li key={step.title}>
                <h2 className="section-title">
                  {index + 1}. {step.title}
                </h2>
                <p className="mt-1">{step.body}</p>
                {"link" in step ? (
                  <a href={step.link.href} target="_blank" rel="noopener noreferrer" className="btn btn-sm mt-2">
                    {step.link.label}
                  </a>
                ) : null}
              </li>
            ))}
          </ol>
          <div className="mt-4 space-y-4">
            <div>
              <label className="label" htmlFor="line-channel-id">
                {text.channelId}
              </label>
              <input id="line-channel-id" name="channelId" className="field" required inputMode="numeric" autoComplete="off" maxLength={200} aria-describedby="line-channel-id-hint" />
              <p id="line-channel-id-hint" className="hint">
                {text.channelIdHint}
              </p>
            </div>
            <div>
              <label className="label" htmlFor="line-secret">
                {text.secret}
              </label>
              <input id="line-secret" name="secret" type="password" className="field" required autoComplete="off" maxLength={400} aria-describedby="line-secret-hint" />
              <p id="line-secret-hint" className="hint">
                {text.secretHint}
              </p>
            </div>
            <button type="submit" className="btn btn-primary" disabled={pending || !ready}>
              {pending ? text.checking : text.submit}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
