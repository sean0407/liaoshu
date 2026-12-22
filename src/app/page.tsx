import Link from "next/link";
import { DemoThread, type DemoStep } from "@/components/landing/demo-thread";
import { Faq } from "@/components/landing/faq";
import { Features } from "@/components/landing/features";
import { PlanTable } from "@/components/landing/plan-table";
import { UseCases } from "@/components/landing/use-cases";
import { LEGAL_LINKS } from "@/components/legal-page";
import { site } from "@/i18n/site";
import { BRAND } from "@/lib/brand";

// 產品首頁。純靜態：不讀 cookies、不查資料庫。

const { hero } = site;

const HERO_THREAD: DemoStep[] = [
  { type: "dm_in", body: hero.demo.ask },
  { type: "dm_out", body: hero.demo.answer },
  { type: "dm_in", body: hero.demo.askEmail },
  { type: "dm_out", body: hero.demo.email },
  {
    type: "note",
    body: (
      <>
        {hero.demo.joined} <span className="tag">{hero.demo.tag}</span>
      </>
    ),
  },
];

const SECTION = "mx-auto w-full max-w-5xl scroll-mt-6 px-5 py-14 md:py-20";
const SECTION_TITLE = "h-display text-[1.75rem] md:text-[2rem]";
const TEXT_LINK = "font-medium text-jade-deep underline underline-offset-4 hover:text-ink";

export default function HomePage() {
  return (
    <>
      <a
        href="#main"
        className="btn btn-primary sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-3 focus:z-10 focus:h-10 focus:px-4"
      >
        跳到主要內容
      </a>

      <header className="border-line-soft border-b">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-5 py-3">
          <Link href="/" className="h-display text-xl">
            {BRAND.name}
          </Link>
          <nav aria-label="主要導覽" className="flex items-center gap-1 sm:gap-2">
            <a href="#features" className="btn btn-ghost btn-sm hidden md:inline-flex">
              可以做什麼
            </a>
            <a href="#plans" className="btn btn-ghost btn-sm hidden md:inline-flex">
              方案
            </a>
            <a href="#faq" className="btn btn-ghost btn-sm hidden md:inline-flex">
              常見問題
            </a>
            <Link href="/login" className="btn btn-ghost btn-sm">
              登入
            </Link>
            <Link href="/signup" className="btn btn-primary btn-sm">
              免費註冊
            </Link>
          </nav>
        </div>
      </header>

      <main id="main" className="flex-1">
        <section className="mx-auto grid w-full max-w-5xl gap-10 px-5 pt-12 pb-14 md:grid-cols-[1.15fr_1fr] md:items-center md:gap-14 md:pt-20 md:pb-24">
          <div>
            <h1 className="h-display text-[2.5rem] md:text-[3.5rem]">
              {hero.title[0]}
              <br />
              {hero.title[1]}
            </h1>
            <p className="muted mt-5 max-w-[32em] text-[1.05rem]">
              {hero.body(BRAND.name)}
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-3">
              <Link href="/signup" className="btn btn-primary h-11 px-6 text-base">
                免費註冊
              </Link>
              <a href="#use-cases" className={TEXT_LINK}>
                {hero.useCases}
              </a>
            </div>
            <p className="faint mt-5 max-w-[36em] text-[0.86rem]">
              {hero.note}
            </p>
          </div>

          <DemoThread
            steps={HERO_THREAD}
            caption={hero.demoCaption}
            animate
            className="w-full max-w-md md:justify-self-end"
          />
        </section>

        <div className="border-line-soft border-t">
          <section id="features" aria-labelledby="features-title" className={SECTION}>
            <h2 id="features-title" className={SECTION_TITLE}>
              可以做什麼
            </h2>
            <p className="muted mt-2 mb-8 max-w-[40em]">{site.featuresIntro}</p>
            <Features />
          </section>
        </div>

        <div className="border-line-soft border-t">
          <section id="use-cases" aria-labelledby="use-cases-title" className={SECTION}>
            <h2 id="use-cases-title" className={SECTION_TITLE}>
              {site.useCasesTitle}
            </h2>
            <p className="muted mt-2 mb-8 max-w-[40em]">右邊是顧客那一端實際會看到的對話。螢光筆標起來的字，是你設定的口令。</p>
            <UseCases />
          </section>
        </div>

        <div className="border-line-soft border-t">
          <section id="plans" aria-labelledby="plans-title" className={SECTION}>
            <h2 id="plans-title" className={SECTION_TITLE}>
              方案
            </h2>
            <p className="muted mt-2 mb-8 max-w-[40em]">
              方案的差別在可連結的帳號數、啟用中的活動數與每月額度。以下是暫定價格，正式收費前可能調整。
            </p>
            <PlanTable />
          </section>
        </div>

        <div className="border-line-soft border-t">
          <section id="faq" aria-labelledby="faq-title" className={SECTION}>
            <h2 id="faq-title" className={`${SECTION_TITLE} mb-8`}>
              常見問題
            </h2>
            <Faq />
          </section>
        </div>

        <div className="border-line-soft border-t">
          <section aria-labelledby="start-title" className={SECTION}>
            <h2 id="start-title" className={SECTION_TITLE}>
              {site.start.title}
            </h2>
            <p className="muted mt-2 max-w-[40em]">{site.start.body}</p>
            <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
              <Link href="/signup" className="btn btn-primary h-11 px-6 text-base">
                免費註冊
              </Link>
              <Link href="/login" className={TEXT_LINK}>
                已經有帳號，登入
              </Link>
            </div>
          </section>
        </div>
      </main>

      <footer className="border-line border-t">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-start justify-between gap-x-10 gap-y-4 px-5 py-8 text-[0.88rem]">
          <div>
            <p className="h-display text-lg">{BRAND.name}</p>
            <p className="muted mt-1 max-w-[40em]">{BRAND.description}</p>
          </div>
          <nav aria-label="頁尾導覽" className="flex flex-wrap gap-x-5 gap-y-2">
            <a href="#features" className="muted underline-offset-4 hover:text-ink hover:underline">
              可以做什麼
            </a>
            <a href="#plans" className="muted underline-offset-4 hover:text-ink hover:underline">
              方案
            </a>
            <a href="#faq" className="muted underline-offset-4 hover:text-ink hover:underline">
              常見問題
            </a>
            <Link href="/login" className="muted underline-offset-4 hover:text-ink hover:underline">
              登入
            </Link>
            <Link href="/signup" className="muted underline-offset-4 hover:text-ink hover:underline">
              免費註冊
            </Link>
            {LEGAL_LINKS.map((link) => (
              <Link key={link.href} href={link.href} className="muted underline-offset-4 hover:text-ink hover:underline">
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
      </footer>
    </>
  );
}
