import Link from "next/link";
import { FEATURE_PAGES, type FeaturePage } from "@/content/site-pages";
import { MAKERS } from "@/content/starters";
import { visibleGuides, type Guide } from "@/lib/guides";
import { DrawDemo, KindPhone, LineDemo, QuizDemo } from "./demos";
import { Faq } from "./faq";
import { SiteShell } from "./shell";

export const WRAP = "mx-auto w-full max-w-5xl px-5";
export const TEXT_LINK = "font-medium text-jade-deep underline underline-offset-4 hover:text-ink";

/** 這一頁的代表色，和它示範的活動相同 */
export const themeOf = (page: FeaturePage) => MAKERS[page.demo.who].theme;

/** 每一頁自己的示範。限時領取的示範就是開頭那支手機，換行業禮物跟著換 */
function Demo({ page }: { page: FeaturePage }) {
  if (page.path === "/online-draw") return <DrawDemo />;
  if (page.path === "/quiz") return <QuizDemo first="skin" />;
  if (page.path === "/line-list") return <LineDemo first="sticker" />;
  return null;
}

export function FeatureView({ page }: { page: FeaturePage }) {
  const guides = visibleGuides().filter((guide) => guide.feature === page.path);
  const demo = page.path !== "/gift";
  return (
    <SiteShell>
      <section className={`${WRAP} grid gap-8 pt-10 pb-12 md:grid-cols-[1.15fr_1fr] md:grid-rows-[auto_1fr] md:gap-x-14 md:gap-y-6 md:pt-16 md:pb-20`}>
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
        </div>
        <div className="min-w-0 md:col-start-2 md:row-span-2 md:row-start-1">
          <KindPhone kind={page.demo.kind} first={page.demo.who} line={page.demo.line ?? false} />
        </div>
        {/* 手機上先看到可以玩的活動，再看步驟 */}
        <ol className="grid content-start gap-2.5">
          {page.steps.map((step, i) => (
            <li key={step} className="flex items-center gap-3 font-medium">
              <span aria-hidden="true" className="bg-marker flex size-8 shrink-0 items-center justify-center rounded-full font-bold">
                {i + 1}
              </span>
              {step}
            </li>
          ))}
        </ol>
      </section>

      {demo ? (
        <section className="bg-surface">
          <div className={`${WRAP} py-12 md:py-20`}>
            <Demo page={page} />
          </div>
        </section>
      ) : null}

      <div className={`${WRAP} grid gap-x-16 gap-y-12 py-12 md:grid-cols-[1.3fr_1fr] md:py-20`}>
        <section aria-labelledby="faq-title">
          <h2 id="faq-title" className="h-display mb-2 text-[1.5rem]">
            常見問題
          </h2>
          <Faq items={page.faq} />
        </section>
        <section aria-labelledby="more-title">
          <h2 id="more-title" className="h-display text-[1.5rem]">
            其他活動
          </h2>
          <ul className="mt-4 grid grid-cols-2 gap-3">
            {FEATURE_PAGES.filter((p) => p.path !== page.path).map((p) => (
              <li key={p.path} className="last:col-span-2">
                <Link href={p.path} className="kind-tile" data-theme={themeOf(p)}>
                  {p.label}
                </Link>
              </li>
            ))}
          </ul>
          <Link href="/pricing" className={`${TEXT_LINK} mt-5 inline-block py-1`}>
            看免費方案的額度
          </Link>
          {guides.length > 0 ? (
            <>
              <h2 className="h-display mt-10 text-[1.5rem]">教學</h2>
              <GuideList guides={guides} />
            </>
          ) : null}
        </section>
      </div>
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
