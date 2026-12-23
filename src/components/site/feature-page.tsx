import Link from "next/link";
import { PageChat } from "@/components/pages/page-chat";
import { FEATURE_PAGES, type FeaturePage } from "@/content/site-pages";
import { visibleGuides, type Guide } from "@/lib/guides";
import { fillTemplate } from "@/lib/pages/template";
import { sample } from "@/lib/pages/draft";
import { toPublicPage } from "@/lib/pages/types";
import { Blocks, rich } from "./rich-text";
import { SiteShell } from "./shell";

export const WRAP = "mx-auto w-full max-w-5xl px-5";
export const TEXT_LINK = "font-medium text-jade-deep underline underline-offset-4 hover:text-ink";

/** 可以直接玩的活動：和粉絲看到的是同一個元件，只是不會真的送出 */
export function TryPhone({ demo, caption = "這就是粉絲看到的畫面，可以直接點。不會留下任何資料。" }: { demo: FeaturePage["demo"]; caption?: string }) {
  const { kind, theme, line = false } = demo;
  const made = line ? fillTemplate("claim", { topic: "換季保養", gift: "換季保養清單" }, "小安保養") : sample(kind, { claim: "小安美妝", quiz: "巷口咖啡", draw: "巷口咖啡" }[kind]);
  const page = toPublicPage({ slug: "", locale: "zh-TW", updated_at: "", ends_at: null, title: made.title, content: { ...made.content, theme }, line });
  return (
    <figure className="w-full">
      <div className="phone">
        <div className="phone-screen phone-demo" data-fan-scroll>
          <PageChat page={page} preview={{ thanks: made.content.thanks, giftUrl: "" }} />
        </div>
      </div>
      <figcaption className="muted mt-3 text-center text-[0.86rem] text-balance">{caption}</figcaption>
    </figure>
  );
}

export function SignUpBand({ title, body }: { title: string; body: string }) {
  return (
    <section className="border-line-soft border-t" aria-labelledby="start-title">
      <div className={`${WRAP} py-14 md:py-20`}>
        <h2 id="start-title" className="h-display text-[1.75rem] text-balance md:text-[2rem]">
          {title}
        </h2>
        <p className="muted mt-2 max-w-[40em]">{body}</p>
        <Link href="/signup" className="btn btn-primary mt-6 h-11 px-6 text-base">
          免費註冊
        </Link>
      </div>
    </section>
  );
}

export function FeatureView({ page }: { page: FeaturePage }) {
  const guides = visibleGuides().filter((guide) => guide.feature === page.path);
  return (
    <SiteShell>
      <section className={`${WRAP} grid gap-10 pt-10 pb-14 md:grid-cols-[1.15fr_1fr] md:gap-14 md:pt-16 md:pb-20`}>
        <div className="md:pt-8">
          <h1 className="h-display text-[2.05rem] text-balance md:text-[3rem]">
            {/* 先在逗號換行，不要斷在詞的中間 */}
            {page.h1.split(/(?<=，)/).map((part) => (
              <span key={part} className="inline-block">
                {part}
              </span>
            ))}
          </h1>
          <p className="mt-5 max-w-[34em] text-[1.08rem] leading-[1.8]">{page.lead}</p>
          <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-3">
            <Link href="/signup" className="btn btn-primary h-11 px-6 text-base">
              免費做一個
            </Link>
            <Link href="/pricing" className={TEXT_LINK}>
              看免費方案的額度
            </Link>
          </div>
        </div>
        <TryPhone demo={page.demo} />
      </section>

      <section className="border-line-soft border-t" aria-labelledby="steps-title">
        <div className={`${WRAP} py-14 md:py-20`}>
          <h2 id="steps-title" className="h-display text-[1.75rem] md:text-[2rem]">
            三步做好
          </h2>
          <ol className="mt-8 grid gap-8 md:grid-cols-3">
            {page.steps.map((step, i) => (
              <li key={step.title} className="flex gap-4 md:flex-col md:gap-3">
                <span aria-hidden="true" className="bg-jade-tint text-jade-deep flex size-9 shrink-0 items-center justify-center rounded-full font-bold">
                  {i + 1}
                </span>
                <div>
                  <h3 className="section-title">{step.title}</h3>
                  <p className="muted mt-1">{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <div className="border-line-soft border-t bg-surface">
        <div className={`${WRAP} grid gap-x-14 gap-y-12 py-14 md:grid-cols-[1.4fr_1fr] md:py-20`}>
          <div className="legal !leading-[1.8] [&>h2:first-child]:mt-0">
            {page.sections.map((section) => (
              <section key={section.title} className="mb-10 last:mb-0">
                <h2 className="!mt-0 !text-[1.5rem]">{section.title}</h2>
                <Blocks blocks={section.blocks} />
              </section>
            ))}
          </div>
          <section aria-labelledby="faq-title">
            <h2 id="faq-title" className="h-display text-[1.5rem]">
              常見問題
            </h2>
            <dl className="mt-4 space-y-6">
              {page.faq.map((item) => (
                <div key={item.q}>
                  <dt className="font-bold">{item.q}</dt>
                  <dd className="legal muted mt-1">{rich(item.a)}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      </div>

      <section className={`${WRAP} py-14 md:py-20`} aria-labelledby="more-title">
        <h2 id="more-title" className="h-display text-[1.5rem]">
          其他活動
        </h2>
        <OtherKinds except={page.path} />
        {guides.length > 0 ? (
          <>
            <h2 className="h-display mt-12 text-[1.5rem]">教學</h2>
            <GuideList guides={guides} />
          </>
        ) : null}
      </section>
      <SignUpBand title="先做一個看看" body="註冊後就有範本可以改，做好的活動先存成草稿，你按下上線，別人才看得到。" />
    </SiteShell>
  );
}

export function GuideList({ guides }: { guides: Guide[] }) {
  return (
    <ul className="border-line-soft mt-4 border-t">
      {guides.map((guide) => (
        <li key={guide.slug} className="border-line-soft border-b">
          <Link href={`/guides/${guide.slug}`} className="group block py-4">
            <span className="font-bold text-jade-deep underline-offset-4 group-hover:underline">{guide.title}</span>
            <span className="muted mt-0.5 block">{guide.description}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** 各種活動的入口 */
export function OtherKinds({ except }: { except?: string }) {
  return (
    <ul className="border-line-soft mt-4 border-t">
      {FEATURE_PAGES.filter((p) => p.path !== except).map((p) => (
        <li key={p.path} className="border-line-soft border-b">
          <Link href={p.path} className="group grid gap-x-10 gap-y-0.5 py-4 md:grid-cols-[11rem_1fr]">
            <span className="font-bold text-jade-deep underline-offset-4 group-hover:underline">{p.label}</span>
            <span className="muted">{p.short}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
