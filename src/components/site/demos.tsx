"use client";

import Link from "next/link";
import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { PageChat } from "@/components/pages/page-chat";
import { Slot } from "@/components/slot";
import { fixGift, giftsFor, MAKER_IDS, MAKERS, pickCode, starterPage, type Maker, type MakerId } from "@/content/starters";
import { toPublicPage, type PageKind } from "@/lib/pages/types";

// 介紹頁的互動示範。都只在瀏覽器裡跑，不送出任何資料；沒開 JavaScript 時顯示一開始的樣子。

const fill = (color: string) => ({ "--fruit": color }) as CSSProperties;
const who = (label: string, value: MakerId, onPick: (id: MakerId) => void) => (
  <Slot label={label} value={value} text={MAKERS[value].me} options={MAKER_IDS.map((id) => ({ value: id, label: MAKERS[id].me }))} onPick={(id) => onPick(id as MakerId)} />
);

function Stage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <h2 className="h-display text-[1.75rem] text-balance md:text-[2.2rem]">{title}</h2>
      <div className="mt-6">{children}</div>
    </>
  );
}

/** 開頭的手機：換行業、換禮物，活動馬上跟著換；喜歡就帶著它去註冊 */
export function KindPhone({ kind, first, line }: { kind: PageKind; first: MakerId; line: boolean }) {
  const [pick, setPick] = useState(() => ({ who: first, kind, gift: giftsFor(first, kind)[0] }));
  const { page, thanks } = useMemo(() => {
    const { title, content } = starterPage(pick);
    return { thanks: content.thanks, page: toPublicPage({ slug: "", locale: "zh-TW", updated_at: "", ends_at: null, title, content, line }) };
  }, [pick, line]);
  return (
    <div>
      <p className="sentence h-display mb-5 text-[1.35rem] !leading-[1.7]">
        我是
        <span className="whitespace-nowrap">
          {who("你是做什麼的", pick.who, (id) => setPick(fixGift({ ...pick, who: id })))}，
        </span>
        {kind === "draw" ? "抽獎送" : "送"}
        <span className="whitespace-nowrap">
          <Slot label="送什麼" value={pick.gift} text={pick.gift} options={giftsFor(pick.who, kind).map((gift) => ({ value: gift, label: gift }))} onPick={(gift) => setPick({ ...pick, gift })} />。
        </span>
      </p>
      <div className="phone">
        <div className="phone-screen phone-demo" data-fan-scroll>
          <PageChat key={pickCode(pick)} page={page} preview={{ thanks, giftUrl: "" }} />
        </div>
      </div>
      <Link href={`/signup?make=${pickCode(pick)}`} className="btn btn-primary btn-lg mt-5 w-full">
        免費做這一個
      </Link>
    </div>
  );
}

const NAMES = ["小美", "阿哲", "Yuki", "芷晴", "大寶", "Leo", "佳佳", "阿凱", "小魚", "Mia", "宗翰", "豆豆", "阿芬", "Ken", "雅婷", "小光", "Zoe", "阿德", "米米", "Ray", "心怡", "胖虎", "Ivy", "老王"];

/** 從 0 到 total-1 抽出不重複的 count 個，每個機會相同 */
function drawFrom(total: number, count: number): number[] {
  const pool = Array.from({ length: total }, (_, i) => i);
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor(Math.random() * (total - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

/** 抽獎：有人登記後規則就鎖住，開獎一次就定了 */
export function DrawDemo() {
  const [places, setPlaces] = useState(3);
  const [prize, setPrize] = useState("三包濾掛");
  const [joined, setJoined] = useState(false);
  const [won, setWon] = useState<number[] | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  /** 按完的按鈕會換掉，焦點跟著到結果或下一顆 */
  const next = (change: () => void) => {
    change();
    requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>("[tabindex], button")?.focus({ preventScroll: true }));
  };
  return (
    <Stage title="在這裡抽一次">
      <p className="sentence h-display text-[1.5rem] !leading-[1.7]">
        抽
        <Slot label="名額" value={String(places)} text={`${places} 位`} disabled={joined} options={[1, 3, 5].map((n) => ({ value: String(n), label: `${n} 位` }))} onPick={(n) => setPlaces(Number(n))} />
        送
        <span className="whitespace-nowrap">
          <Slot label="獎品" value={prize} text={prize} disabled={joined} options={["三包濾掛", "手沖壺組", "一組貼圖"].map((gift) => ({ value: gift, label: gift }))} onPick={setPrize} />。
        </span>
      </p>
      <ul aria-label="示範用的登記名單" className="demo-crowd mt-5">
        {NAMES.map((name, i) => (
          <li key={name} data-on={joined ? "" : undefined} data-won={won?.includes(i) ? "" : undefined}>
            <span aria-hidden="true" className="fruit" style={fill(won?.includes(i) ? "var(--color-ripe)" : joined ? "#ffc233" : "#c9d3b8")} />
            {name}
          </li>
        ))}
      </ul>
      <div ref={panel} className="mt-5 flex min-h-11 flex-wrap items-center gap-3" aria-live="polite">
        {!joined ? (
          <button type="button" className="btn btn-primary" onClick={() => next(() => setJoined(true))}>
            讓 {NAMES.length} 位粉絲登記
          </button>
        ) : !won ? (
          <>
            <button type="button" className="btn btn-primary" onClick={() => next(() => setWon(drawFrom(NAMES.length, places)))}>
              開獎
            </button>
            <p>有人登記，名額和獎品就鎖住了。真的活動要等截止才能開獎</p>
          </>
        ) : (
          <>
            <div tabIndex={-1} className="bg-paper w-full max-w-md rounded-[20px] p-5">
              <h3 className="section-title">抽獎結果，人人看得到</h3>
              <p className="muted mt-1">
                {NAMES.length} 位登記，抽 {places} 位送{prize}
              </p>
              <p className="mt-2 text-[1.15rem] font-bold">{won.map((i) => `${NAMES[i][0]}***`).join("、")}</p>
            </div>
            <p>抽完不能重抽</p>
            <button
              type="button"
              className="btn"
              onClick={() =>
                next(() => {
                  setJoined(false);
                  setWon(null);
                })
              }
            >
              辦下一場
            </button>
          </>
        )}
      </div>
    </Stage>
  );
}

/** 測驗：點一個答案，看它算到哪一種結果 */
export function QuizDemo({ first }: { first: MakerId }) {
  const [id, setId] = useState<MakerId>(first);
  const [picks, setPicks] = useState<Record<number, number>>({});
  const { quiz, ask }: Maker = MAKERS[id];
  const counts = quiz.results.map((_, r) => Object.values(picks).filter((v) => v === r).length);
  const done = Object.keys(picks).length === quiz.questions.length;
  // 一樣多時算前面那一種，和真的測驗相同
  const best = done ? counts.indexOf(Math.max(...counts)) : null;
  return (
    <Stage title="每個答案，連到一種結果">
      <p className="sentence h-display text-[1.35rem] !leading-[1.7]">
        我是
        {who("換一個行業", id, (next) => {
          setId(next);
          setPicks({});
        })}
        。
      </p>
      <div className="mt-5 grid gap-8 md:grid-cols-[1.2fr_1fr]">
        <div className="space-y-6">
          {quiz.questions.map((question, q) => (
            <fieldset key={question.prompt}>
              <legend className="font-bold">{question.prompt}</legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {question.options.map((option, r) => (
                  <button key={option} type="button" className="pick-chip" aria-pressed={picks[q] === r} onClick={() => setPicks({ ...picks, [q]: r })}>
                    {option}
                  </button>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
        <ul aria-label="測驗結果" aria-live="polite" className="grid content-start gap-3">
          {quiz.results.map((result, r) => (
            <li key={result.title} className="demo-result" data-on={best === r ? "" : undefined}>
              <span className="flex items-center justify-between gap-3">
                <b className="text-[1.15rem]">{result.title}</b>
                <span className="flex gap-1.5">
                  {quiz.questions.map((_, n) => (
                    <span key={n} aria-hidden="true" className="fruit" style={fill(n < counts[r] ? "var(--color-ripe)" : "var(--color-line)")} />
                  ))}
                  <span className="sr-only">{counts[r]} 個答案</span>
                </span>
              </span>
              {best === r ? <span className="tag mt-2">自動貼上「{ask.options[r].tag}」</span> : null}
            </li>
          ))}
        </ul>
      </div>
    </Stage>
  );
}

const FRIENDS = 120;

/** LINE 名單：點標籤，看會傳給幾位、用掉幾則 */
export function LineDemo({ first }: { first: MakerId }) {
  const [group, setGroup] = useState<number | null>(null);
  const { ask, news }: Maker = MAKERS[first];
  /** 每三位裡一位是第一種、兩位裡剩下的一半是第二種；其他還不知道 */
  const kind = (i: number) => (i % 3 === 0 ? 0 : i % 4 === 1 ? 1 : null);
  const count = (g: number | null) => Array.from({ length: FRIENDS }, (_, i) => i).filter((i) => g === null || kind(i) === g).length;
  const n = count(group);
  return (
    <Stage title="點一個標籤，看會傳給誰">
      <div className="grid gap-8 md:grid-cols-[1.3fr_1fr]">
        <div>
          <div role="group" aria-label="傳給誰" className="flex flex-wrap gap-2">
            {[null, 0, 1].map((g) => (
              <button key={g ?? "all"} type="button" className="pick-chip" aria-pressed={group === g} onClick={() => setGroup(g)}>
                {g === null ? "全部的人" : ask.options[g].tag} {count(g)}
              </button>
            ))}
          </div>
          <div aria-hidden="true" className="mt-5 flex flex-wrap gap-1.5">
            {Array.from({ length: FRIENDS }, (_, i) => (
              <span key={i} className="fruit" style={fill(group === null || kind(i) === group ? "var(--color-ripe)" : "var(--color-line)")} />
            ))}
          </div>
        </div>
        <div aria-live="polite">
          <p className="h-display text-[2.2rem]">用掉 {n} 則</p>
          <p className="mt-1">{group === null ? `示範：名單裡有 ${FRIENDS} 位粉絲` : `比傳給全部的人省 ${FRIENDS - n} 則`}</p>
          <p className="bubble bubble-out mt-4 w-fit">{group === null ? "這個月有新消息，點進來看看" : news[group]}</p>
        </div>
      </div>
    </Stage>
  );
}
