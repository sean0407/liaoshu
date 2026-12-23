"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Maker } from "@/content/starters";
import { NAMES, NARROW, WIDE } from "./orchard-map";

/** 兩種人的果子顏色 */
const RIPE = ["#ffc233", "#ef6a35"];

function Branches({ map, height, className }: { map: typeof WIDE; height: number; className: string }) {
  return (
    <svg className={`orchard-branches ${className}`} viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true">
      {map.paths.map((d, i) => (
        <path key={d} d={d} fill="none" stroke="#5a7a4e" strokeWidth={7 - i} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  );
}

/** 果園：點一顆青果子，聊一句，他就熟了；再點標籤，只傳給那一群人。you 是訪客剛剛在上面玩出來的答案，start 是帶著他選的活動去註冊的網址。 */
export function Orchard({ maker, you, start }: { maker: Maker; you: number | null; start: string }) {
  const [met, setMet] = useState<Record<number, number>>({});
  const [asking, setAsking] = useState<number | null>(null);
  const [group, setGroup] = useState<number | null>(null);
  const [sent, setSent] = useState(false);
  const scene = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLAnchorElement>(null);
  const fruit = (i: number) => scene.current?.querySelector<HTMLElement>(`[data-fruit="${i}"]`);

  // 剛在上面玩過活動的人，自己就是第一顆熟的果子
  const all: Record<number, number> = you === null ? met : { ...met, 1: you };
  const counts = [0, 1].map((n) => Object.values(all).filter((v) => v === n).length);
  const total = counts[0] + counts[1];
  const name = (i: number) => (i === 1 && you !== null ? "你" : NAMES[i]);

  useEffect(() => {
    if (asking === null) return;
    card.current?.querySelector("button")?.focus({ preventScroll: true });
    const outside = (event: Event) => !card.current?.contains(event.target as Node) && setAsking(null);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [asking]);

  // 按下「傳給」後按鈕會換成連結，焦點跟著過去
  useEffect(() => {
    if (sent) next.current?.focus({ preventScroll: true });
  }, [sent]);

  function answer(option: number) {
    const id = asking!;
    setMet({ ...met, [id]: option });
    setAsking(null);
    setSent(false);
    setGroup(null);
    fruit(id)?.focus({ preventScroll: true });
  }

  return (
    <div ref={scene} className="orchard">
      <Branches map={WIDE} height={300} className="max-md:hidden" />
      <Branches map={NARROW} height={300} className="md:hidden" />
      <ul aria-label="示範用的粉絲">
        {WIDE.spots.map((spot, i) => {
          const small = NARROW.spots[i];
          const kind = all[i];
          const ripe = kind !== undefined;
          return (
            <li
              key={i}
              className={`orchard-spot ${small ? "" : "max-md:hidden"}`}
              data-off={group !== null && kind !== group ? "" : undefined}
              style={{ "--x": `${spot.x}%`, "--y": `${spot.y + spot.branch}px`, "--mx": `${small?.x ?? 0}%`, "--my": `${(small?.y ?? 0) + spot.branch}px` } as CSSProperties}
            >
              <button
                type="button"
                data-fruit={i}
                className="orchard-fruit"
                data-ripe={ripe ? "" : undefined}
                aria-label={ripe ? `${name(i)}，${maker.ask.options[kind].tag}` : `${name(i)}，還不認識`}
                aria-expanded={asking === i}
                onClick={() => {
                  if (!ripe) return setAsking(i);
                  setSent(false);
                  setGroup(kind);
                }}
              >
                <svg viewBox="0 0 62 66" aria-hidden="true">
                  <path d={`M31 14 V${2 - spot.branch}`} stroke="#5a7a4e" strokeWidth="3" />
                  <path d="M32 12c4-10 14-12 20-9-3 8-11 12-20 9" fill="#4f8a4a" />
                  <path className="orchard-skin" style={ripe ? { fill: RIPE[kind] } : undefined} d="M31 13c17-6 28 5 27 22S45 64 31 64 5 52 4 35s10-28 27-22" />
                </svg>
                {ripe ? <span className="orchard-name">{name(i)}</span> : null}
              </button>
              {sent && kind === group ? <span className="orchard-got">收到了</span> : null}
            </li>
          );
        })}
      </ul>

      {asking !== null ? (
        <div
          ref={card}
          role="dialog"
          aria-label={`問${NAMES[asking]}`}
          className="orchard-ask"
          style={{ "--x": `${WIDE.spots[asking].x}%`, "--y": `${WIDE.spots[asking].y + 96}px`, "--mx": `${NARROW.spots[asking]?.x ?? 0}%`, "--my": `${(NARROW.spots[asking]?.y ?? 0) + 96}px` } as CSSProperties}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            fruit(asking)?.focus({ preventScroll: true });
            setAsking(null);
          }}
        >
          <p className="font-medium">{maker.ask.prompt}</p>
          {maker.ask.options.map((option, n) => (
            <button key={option.tag} type="button" className="btn w-full" onClick={() => answer(n)}>
              {option.label}
            </button>
          ))}
        </div>
      ) : null}

      <div className="orchard-say">
        <h2 className="h-display text-[2.3rem] md:text-[3.6rem]">
          把路過的人，
          <br />
          聊成熟客
        </h2>
        <div aria-live="polite">
          <p className="mt-2 text-[1.05rem]">{sent && group !== null ? `「${maker.news[group]}」` : total > 0 ? `認識 ${total} 位了` : "點一顆青果子（示範，不是真人）"}</p>
          <div className="mt-4 flex min-h-11 flex-wrap items-center gap-2">
            {maker.ask.options.map((option, n) =>
              counts[n] > 0 ? (
                <button
                  key={option.tag}
                  type="button"
                  className="orchard-tag"
                  aria-pressed={group === n}
                  onClick={() => {
                    setSent(false);
                    setGroup(group === n ? null : n);
                  }}
                >
                  {option.tag} {counts[n]}
                </button>
              ) : null,
            )}
            {group === null ? null : sent ? (
              <Link ref={next} href={start} className="btn btn-primary">
                換你做一個
              </Link>
            ) : (
              <button type="button" className="btn btn-primary" onClick={() => setSent(true)}>
                傳給這 {counts[group]} 位
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
