"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { PageChat } from "@/components/pages/page-chat";
import { Slot } from "@/components/slot";
import { FIRST_PICK, fixGift, giftsFor, MAKER_IDS, MAKERS, pickCode, starterPage, type MakerId, type Pick3 } from "@/content/starters";
import { site } from "@/i18n/site";
import { PAGE_KINDS, resolveAnswers, toPublicPage, type PageKind } from "@/lib/pages/types";
import { Orchard } from "./orchard";

/** 首頁的開場：點句子裡的字，手機裡的活動馬上換。玩過之後，自己會出現在下面的果園裡。 */
export function Playground() {
  const [pick, setPick] = useState<Pick3>(FIRST_PICK);
  const [you, setYou] = useState<number | null>(null);
  const maker = MAKERS[pick.who];
  const { page, thanks, content } = useMemo(() => {
    const made = starterPage(pick);
    return { content: made.content, thanks: made.content.thanks, page: toPublicPage({ slug: "", locale: "zh-TW", updated_at: "", ends_at: null, title: made.title, content: made.content, line: true }) };
  }, [pick]);
  const change = (patch: Partial<Pick3>) => {
    setPick(fixGift({ ...pick, ...patch }));
    setYou(null);
  };
  const start = `/signup?make=${pickCode(pick)}`;
  const key = `${pick.who}-${pick.kind}-${pick.gift}`;

  return (
    <div className="bg-leaf text-cream on-leaf overflow-x-clip">
      <section className="mx-auto grid w-full max-w-5xl gap-10 px-5 pt-8 pb-12 md:grid-cols-[1.2fr_1fr] md:items-center md:gap-14 md:pt-12 md:pb-16">
        <div>
          <h1 aria-label={`我是${maker.me}，想辦${site.kinds[pick.kind]}，送粉絲${pick.gift}。`} className="h-display text-[clamp(1.95rem,10.2vw,2.35rem)] !leading-[1.45] md:text-[3.5rem]">
            我是
            <span className="whitespace-nowrap">
              <Slot label="你是做什麼的" value={pick.who} text={maker.me} options={MAKER_IDS.map((id) => ({ value: id, label: MAKERS[id].me }))} onPick={(who) => change({ who: who as MakerId })} />
              ，
            </span>
            <br />
            想辦
            <span className="whitespace-nowrap">
              <Slot label="想辦什麼" value={pick.kind} text={site.kinds[pick.kind]} options={PAGE_KINDS.map((kind) => ({ value: kind, label: site.kinds[kind] }))} onPick={(kind) => change({ kind: kind as PageKind })} />
              ，
            </span>
            <br />
            送粉絲
            <span className="whitespace-nowrap">
              <Slot label="送什麼" value={pick.gift} text={pick.gift} options={giftsFor(pick.who, pick.kind).map((gift) => ({ value: gift, label: gift }))} onPick={(gift) => change({ gift })} />
              。
            </span>
          </h1>
          <p className="mt-6 max-w-[30em] text-[1.05rem]">{site.hero.body}</p>
          <Link href={start} className="btn btn-primary btn-lg mt-6">
            {site.hero.start}
          </Link>
        </div>
        <div className="phone phone-on-leaf">
          <div className="phone-screen phone-demo" data-fan-scroll>
            <PageChat key={key} page={page} preview={{ thanks, giftUrl: "", onDone: (picks) => setYou(Math.max(0, maker.ask.options.findIndex((o) => resolveAnswers(content, picks)?.tags.includes(o.tag)))) }} />
          </div>
        </div>
      </section>
      <Orchard key={pick.who} maker={maker} you={you} start={start} />
    </div>
  );
}
