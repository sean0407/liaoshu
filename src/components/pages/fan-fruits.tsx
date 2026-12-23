"use client";

import Link from "next/link";
import { useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { t } from "@/i18n/app";
import type { FreshFan } from "@/lib/pages/lists";

type Fruit = FreshFan & { color: string; from: string };
type Source = { key: string; pageId: string | null; title: string; count: number; color: string };

const text = t.home;
const fill = (color: string) => ({ "--fruit": color }) as CSSProperties;

function SourceRow({ source, dot }: { source: Source; dot: boolean }) {
  return (
    <li className="flex items-start gap-2.5">
      {dot ? <span aria-hidden="true" className="fruit mt-1" style={fill(source.color)} /> : null}
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {source.pageId ? (
          <Link href={`/app/fans?from=${source.pageId}`} className="underline-offset-2 hover:underline">
            {source.title}
          </Link>
        ) : (
          source.title
        )}
      </span>
      <span className="shrink-0 font-medium">
        {source.count.toLocaleString("zh-TW")} {text.unit}
      </span>
    </li>
  );
}

/** 一顆果子是一位粉絲，先打開最新的那一位；點別顆就看得到他是誰、從哪個活動來。整串只佔一個 Tab，用方向鍵選。 */
export function FanFruits({ fans, sources, rest, more }: { fans: Fruit[]; sources: Source[]; rest: Source[]; more: boolean }) {
  const [at, setAt] = useState(0);
  const row = useRef<HTMLDivElement>(null);
  const fan = fans.at(at);

  function move(event: KeyboardEvent) {
    const next = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: fans.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const to = Math.min(fans.length - 1, Math.max(0, next));
    setAt(to);
    row.current?.querySelectorAll<HTMLElement>("button")[to]?.focus();
  }

  return (
    <div className="mt-5 grid gap-x-10 gap-y-6 md:grid-cols-[1.2fr_1fr]">
      <div className="min-w-0">
        <div ref={row} role="group" aria-label={text.fruits} className="-m-1 flex flex-wrap" onKeyDown={move}>
          {fans.map((one, i) => (
            <button
              key={one.id}
              type="button"
              tabIndex={i === at ? 0 : -1}
              aria-pressed={i === at}
              aria-label={`${one.name}，${one.from}`}
              className="fruit-pick"
              onClick={() => setAt(i)}
            >
              <span aria-hidden="true" className="fruit" style={fill(one.color)} />
            </button>
          ))}
        </div>
        {more && fan ? <p className="muted mt-2 text-[0.86rem]">{text.newest(fans.length)}</p> : null}
        <div aria-live="polite">
          {fan ? (
            <div className="subpanel mt-3 p-4 [overflow-wrap:anywhere]">
              <p className="font-medium">{fan.name}</p>
              <p className="muted text-[0.9rem]">{t.fans.from(fan.from)}</p>
              {fan.tags.length > 0 ? (
                <p className="mt-2 flex flex-wrap gap-1.5">
                  {fan.tags.map((tag) => (
                    <span key={tag} className="tag tag-wrap">
                      {tag}
                    </span>
                  ))}
                </p>
              ) : null}
              {fan.contactId ? (
                <Link href={`/app/inbox?c=${fan.contactId}`} className="btn btn-sm mt-3">
                  {t.inbox.openChat}
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      <div className="min-w-0">
        <ul aria-label={text.sourcesTitle} className="space-y-2">
          {sources.map((s) => (
            <SourceRow key={s.key} source={s} dot />
          ))}
        </ul>
        {rest.length > 0 ? (
          <details className="more mt-1">
            <summary>{text.others(rest.length, rest.reduce((sum, s) => sum + s.count, 0).toLocaleString("zh-TW"))}</summary>
            <ul className="mt-1 space-y-1.5 text-[0.93rem]">
              {rest.map((s) => (
                <SourceRow key={s.key} source={s} dot={false} />
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    </div>
  );
}
