"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { drawWinnersAction } from "@/app/actions/pages";
import { t } from "@/i18n/app";
import type { DrawRecord } from "@/lib/pages/lists";
import { formatDateTime } from "../page";

const text = t.draw;

/** 先列出幾位得獎者，其他的摺起來 */
const SHOWN = 5;

function Winners({ winners, start }: { winners: DrawRecord["winners"]; start?: number }) {
  return (
    <ol className="mt-2 list-decimal space-y-1 pl-7" start={start}>
      {winners.map(({ id, person }) => (
        <li key={id} className="[overflow-wrap:anywhere]">
          {person ? (
            <>
              {[person.name, person.email].filter(Boolean).join(" ") || t.fans.unnamed}
              {person.lineContact ? (
                <Link href={`/app/inbox?c=${person.lineContact}`} className="ml-2 whitespace-nowrap text-jade-deep underline underline-offset-2">
                  {text.openLine}
                </Link>
              ) : null}
              {person.reachable ? null : <span className="muted">（{text.optedOut}）</span>}
            </>
          ) : (
            <span className="muted">{text.deleted}</span>
          )}
        </li>
      ))}
    </ol>
  );
}

/** 抽獎活動的開獎區：截止前顯示人數，截止後可以抽，抽完留下每一次的紀錄 */
export function DrawPanel({ pageId, proofUrl, winners, endsAt, ended, pool, draws }: {
  pageId: string;
  /** 公開的抽獎結果頁 */
  proofUrl: string;
  winners: number;
  endsAt: string | null;
  /** 伺服器判斷的是否已截止 */
  ended: boolean;
  pool: number;
  draws: DrawRecord[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // 同一次抽獎固定用同一個編號，斷線後再按一次不會多抽。抽成功才換下一個。
  const [draw, setDraw] = useState<string | null>(null);
  const drawn = draws.length > 0;

  // 停在這一頁等到截止時，自動換成可以抽的狀態。計時器最多設一小時，手機從背景回來時也再看一次。
  useEffect(() => {
    if (ended || !endsAt) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const wait = Date.parse(endsAt) - Date.now();
      if (wait <= 0) router.refresh();
      // 手機的時鐘可能比伺服器快，過了截止時間還沒換畫面就隔幾秒再試。
      timer = setTimeout(check, wait <= 0 ? 5000 : Math.min(wait + 500, 3600_000));
    };
    timer = setTimeout(check, Math.min(Math.max(Date.parse(endsAt) - Date.now(), 0) + 500, 3600_000));
    const visible = () => {
      if (document.visibilityState !== "visible") return;
      router.refresh(); // 手機時鐘不準也沒關係，由伺服器判斷有沒有截止
      check();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [ended, endsAt, router]);

  function run() {
    if (!window.confirm(drawn ? text.extraConfirm : text.runConfirm(Math.min(winners, pool), pool))) return;
    // 上一次其實抽成功、只是沒收到回覆時，紀錄裡已經有它，這次要用新的編號。
    const id = draw && !draws.some((d) => d.id === draw) ? draw : crypto.randomUUID();
    setDraw(id);
    setError(null);
    startTransition(async () => {
      const result = await drawWinnersAction({ page: pageId, draw: id, after: draws.at(-1)?.id ?? null }).catch(() => ({ ok: false, error: text.errors.failed }));
      if (result.ok) setDraw(null);
      else setError(result.error ?? text.errors.failed);
      router.refresh();
    });
  }

  return (
    <section className="panel mb-6 p-4 sm:p-5" aria-labelledby="draw-title">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 id="draw-title" className="section-title">
          {text.title}
        </h2>
        <a href="/help/draw" target="_blank" rel="noopener" className="muted text-[0.88rem] underline underline-offset-2">
          {text.help}
        </a>
      </div>
      {!drawn ? <p className="mt-2">{text.pool(pool)}</p> : null}
      {!drawn ? <p className="muted">{ended ? (pool > 0 ? text.ready : text.none) : endsAt ? text.waiting(formatDateTime(endsAt)) : t.editor.drawNeedsEnd}</p> : null}

      {draws.map((record) => (
        <div key={record.id} className="border-line-soft mt-4 border-t pt-4 first-of-type:border-0">
          <p className="font-medium">{(record.kind === "first" ? text.first : text.extraRecord)(record.winners.length, record.pool)}</p>
          <p className="faint text-[0.84rem]">{formatDateTime(record.drawn_at)}</p>
          <Winners winners={record.winners.slice(0, SHOWN)} />
          {record.winners.length > SHOWN ? (
            <details className="more mt-1">
              <summary>{text.moreWinners(record.winners.length - SHOWN)}</summary>
              <Winners winners={record.winners.slice(SHOWN)} start={SHOWN + 1} />
            </details>
          ) : null}
        </div>
      ))}

      {drawn ? <p className="hint [overflow-wrap:anywhere]">{text.tagNote(draws[0].winner_tag)}</p> : null}
      <p className="hint">
        {drawn ? text.proof : text.proofLater}{" "}
        <a href={proofUrl} target="_blank" rel="noopener" className="text-jade-deep underline underline-offset-2">
          {text.proofLink}
        </a>
      </p>
      {drawn && pool === 0 ? <p className="hint">{text.noMore}</p> : null}
      {error ? (
        <p role="alert" className="notice notice-error mt-3">
          {error}
        </p>
      ) : null}
      {ended && pool > 0 ? (
        <button type="button" className={`btn mt-4 ${drawn ? "" : "btn-primary"}`} disabled={pending} onClick={run}>
          {pending ? text.drawing : drawn ? text.extra : text.run(Math.min(winners, pool))}
        </button>
      ) : null}
    </section>
  );
}
