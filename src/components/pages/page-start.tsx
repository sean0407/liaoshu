"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import { fromTemplateAction, makePageAction, type CreateState } from "@/app/actions/page-ai";
import { FIRST_PICK, fixGift, giftsFor, MAKER_IDS, MAKERS, starterPage, type MakerId, type Pick3 } from "@/content/starters";
import { t } from "@/i18n/app";
import { site } from "@/i18n/site";
import { fillTemplate } from "@/lib/pages/template";
import { PAGE_KINDS, toPublicPage, type PageKind } from "@/lib/pages/types";
import { useReady } from "@/lib/use-ready";
import { Slot } from "../slot";
import { PageChat } from "./page-chat";

const text = t.start;

/** who 是清單裡的身分；自己寫的時候是空的，改用 topic。own：禮物是自己寫的，換玩法時留著 */
type Sentence = { who: MakerId | null; topic: string; kind: PageKind; gift: string; own: boolean };
const sentence = (pick: Pick3): Sentence => ({ ...pick, topic: "", own: false });

/** 「我是賣皮件的」打進來只留「皮件」，不然會變成「做賣皮件的的」 */
const bareTopic = (value: string) => value.replace(/^我是(?=.)/, "").replace(/^[做賣](?=.)/, "").replace(/(?<=.)的$/, "");
const meText = (topic: string) => (/^[教畫寫拍開]/.test(topic) ? `${topic}的` : `做${topic}的`);

/** 做一個活動：和首頁一樣，點句子裡的字，手機裡馬上看到；也可以自己說一句，交給 AI 寫。都會先存成草稿。 */
export function PageStart({ organizer, first = FIRST_PICK, ai, limits }: { organizer: string; first?: Pick3; ai: { ready: boolean; left: number; limit: number }; limits: { wish: number; topic: number; gift: number } }) {
  const router = useRouter();
  const id = useId();
  const top = useRef<HTMLFormElement>(null);
  const ready = useReady();
  const [wish, setWish] = useState("");
  const [made, setMade] = useState<Sentence>(() => sentence(first));
  const [giftUrl, setGiftUrl] = useState("");
  const [state, setState] = useState<CreateState & { from?: "ai" | "template" }>({});
  const [running, setRunning] = useState<"ai" | "template" | null>(null);
  const [pending, startTransition] = useTransition();
  const created = useRef(false);

  // 做好後會換到編輯頁，這一頁被 Next.js 藏起來保留。下次打開要是空白的，不會誤以為上一個還沒做好。
  useLayoutEffect(
    () => () => {
      if (!created.current) return;
      created.current = false;
      setWish("");
      setGiftUrl("");
      setMade(sentence(FIRST_PICK));
      setState({});
    },
    [],
  );

  // AI 幫不上忙時，把上面那句話帶到眼前
  useEffect(() => {
    if (state.fallback) top.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [state]);

  const { who, kind, gift, topic } = made;
  const preview = useMemo(() => {
    const page = who ? starterPage({ who, kind, gift }, organizer) : fillTemplate(kind, { topic, gift }, organizer);
    return { thanks: page.content.thanks, page: toPublicPage({ slug: "", locale: "zh-TW", updated_at: "", ends_at: null, title: page.title, content: page.content, line: false }) };
  }, [who, kind, gift, topic, organizer]);

  /** 換了身分或玩法，禮物跟著換；自己寫的禮物不動 */
  function change(patch: Partial<Sentence>) {
    setState({});
    setMade((now) => {
      const next = { ...now, ...patch };
      if (next.own) return next;
      return next.who ? { ...next, ...fixGift({ who: next.who, kind: next.kind, gift: next.gift }) } : { ...next, gift: text.gifts[next.kind].includes(next.gift) ? next.gift : text.gifts[next.kind][0] };
    });
  }

  function create(from: "ai" | "template", run: () => Promise<CreateState>) {
    setState({});
    setRunning(from);
    startTransition(async () => {
      const result = await run().catch(() => ({ error: from === "ai" ? text.errors.failed : text.errors.save, fallback: from === "ai" }) as CreateState);
      if (!result.id) return setState({ ...result, from });
      created.current = true;
      // 包在 transition 裡，換頁完成前按鈕維持停用，不會按出兩份
      startTransition(() => router.push(`/app/pages/${result.id}?done=made`));
    });
  }

  const error = (from: "ai" | "template") =>
    state.error && state.from === from ? (
      <p role="alert" className="notice notice-error mt-3">
        {state.error}
      </p>
    ) : null;
  const gifts = who ? giftsFor(who, kind) : [...text.gifts[kind]];

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_23.5rem] lg:gap-14">
      <div className="min-w-0 space-y-9">
        <form
          ref={top}
          className="scroll-mt-6"
          onSubmit={(event) => {
            event.preventDefault();
            create("template", () => fromTemplateAction({ who, kind, topic, gift, giftUrl: kind === "draw" ? "" : giftUrl }));
          }}
        >
          <div className="sentence">
            我是
            <span className={who ? "whitespace-nowrap" : undefined}>
              <Slot
                label={text.who}
                value={who ?? ""}
                text={who ? MAKERS[who].me : meText(topic)}
                options={MAKER_IDS.map((key) => ({ value: key, label: MAKERS[key].me }))}
                onPick={(value) => change({ who: value as MakerId, topic: "" })}
                custom={{ placeholder: text.whoOwn, max: limits.topic, onWrite: (value) => change({ who: null, topic: bareTopic(value) }) }}
                disabled={pending}
              />
              ，
            </span>
            <br />
            想辦
            <span className="whitespace-nowrap">
              <Slot label={text.kind} value={kind} text={site.kinds[kind]} options={PAGE_KINDS.map((key) => ({ value: key, label: site.kinds[key] }))} onPick={(value) => change({ kind: value as PageKind })} disabled={pending} />，
            </span>
            <br />
            送粉絲
            <span className={gift.length < 6 ? "whitespace-nowrap" : undefined}>
              <Slot
                label={text.gift}
                value={gift}
                text={gift}
                options={gifts.map((name) => ({ value: name, label: name }))}
                onPick={(value) => change({ gift: value, own: false })}
                custom={{ placeholder: text.giftOwn, max: limits.gift, onWrite: (value) => change({ gift: value, own: true }) }}
                disabled={pending}
              />
              。
            </span>
          </div>
          {kind === "draw" ? null : (
            <div className="mt-6 max-w-md">
              <label className="label" htmlFor={`${id}-gift-url`}>
                {text.giftLink}
              </label>
              <input id={`${id}-gift-url`} type="url" inputMode="url" className="field" maxLength={500} placeholder={text.giftLinkLater} value={giftUrl} readOnly={pending} onChange={(e) => setGiftUrl(e.target.value)} />
            </div>
          )}
          <button type="submit" className="btn btn-primary btn-lg mt-6" disabled={pending || !ready}>
            {pending && running === "template" ? text.creating : text.useTemplate}
          </button>
          <p className="hint">{text.note}</p>
          {error("template")}
        </form>

        {!ai.ready ? null : ai.left > 0 ? (
          <form
            className="border-line border-t pt-7"
            onSubmit={(event) => {
              event.preventDefault();
              create("ai", () => makePageAction(wish));
            }}
          >
            <label className="section-title" htmlFor={`${id}-wish`}>
              {text.wish}
            </label>
            <textarea id={`${id}-wish`} rows={3} required maxLength={limits.wish} className="field mt-3" placeholder={text.placeholder} value={wish} readOnly={pending} onChange={(e) => setWish(e.target.value)} />
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <button type="submit" className="btn" disabled={pending || !ready}>
                {pending && running === "ai" ? text.making : text.make}
              </button>
              <span className="muted text-[0.88rem]">{text.left(ai.left)}</span>
            </div>
            {error("ai")}
          </form>
        ) : (
          <p className="hint">{text.errors.quota(ai.limit)}</p>
        )}
      </div>

      <div className="phone w-full self-start">
        <div className="phone-screen phone-demo" data-fan-scroll>
          <PageChat key={`${who}-${topic}-${kind}-${gift}`} page={preview.page} preview={{ thanks: preview.thanks, giftUrl }} />
        </div>
      </div>
    </div>
  );
}
