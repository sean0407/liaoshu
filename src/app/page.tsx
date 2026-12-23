import Link from "next/link";
import { UseCases } from "@/components/landing/use-cases";
import { OtherKinds, SignUpBand, TEXT_LINK, TryPhone, WRAP } from "@/components/site/feature-page";
import { SiteShell } from "@/components/site/shell";
import { site } from "@/i18n/site";
import { BRAND } from "@/lib/brand";
import { publicMetadata, siteUrl } from "@/lib/site";

// 產品首頁。純靜態：不讀 cookies、不查資料庫。

const { hero, kinds, after, comments } = site;

export const metadata = publicMetadata({ path: "/", title: `${BRAND.name}｜${BRAND.tagline}`, description: "給創作者和小品牌的粉絲互動工具：做線上抽獎、互動測驗和限時領取活動，把粉絲留在 LINE 與 Email 名單，之後還能再聯絡。免費就能開始。", absolute: true });

const BLOCK = `${WRAP} py-14 md:py-20`;
const TITLE = "h-display text-[1.75rem] text-balance md:text-[2rem]";

/** 告訴搜尋引擎網站名稱與營運的組織。只寫頁面上看得到的事實 */
const ABOUT = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "Organization", "@id": `${siteUrl()}/#organization`, name: BRAND.name, url: siteUrl(), logo: `${siteUrl()}/apple-icon.png` },
    { "@type": "WebSite", name: BRAND.name, url: siteUrl(), inLanguage: "zh-Hant-TW", publisher: { "@id": `${siteUrl()}/#organization` } },
  ],
};

export default function HomePage() {
  return (
    <SiteShell>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ABOUT).replace(/</g, "\\u003c") }} />
      <section className={`${WRAP} grid gap-10 pt-10 pb-14 md:grid-cols-[1.15fr_1fr] md:items-center md:gap-14 md:pt-14 md:pb-20`}>
        <div>
          <h1 className="h-display text-[2.5rem] md:text-[3.5rem]">
            {hero.title[0]}
            <br />
            {hero.title[1]}
          </h1>
          <p className="mt-5 max-w-[32em] text-[1.05rem] leading-[1.8]">{hero.body(BRAND.name)}</p>
          <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-3">
            <Link href="/signup" className="btn btn-primary h-11 px-6 text-base">
              免費註冊
            </Link>
            <Link href="/pricing" className={TEXT_LINK}>
              {hero.pricing}
            </Link>
          </div>
        </div>
        <TryPhone demo={{ kind: "quiz", theme: "leaf" }} caption={hero.demo} />
      </section>

      <section className="border-line-soft border-t bg-surface" aria-labelledby="kinds-title">
        <div className={BLOCK}>
          <h2 id="kinds-title" className={TITLE}>
            {kinds.title}
          </h2>
          <p className="muted mt-2 mb-6 max-w-[40em]">{kinds.body}</p>
          <OtherKinds />
        </div>
      </section>

      <section className="border-line-soft border-t" aria-labelledby="after-title">
        <div className={BLOCK}>
          <h2 id="after-title" className={TITLE}>
            {after.title}
          </h2>
          <p className="muted mt-2 max-w-[40em]">{after.body}</p>
          <dl className="mt-8 grid gap-x-14 gap-y-8 md:grid-cols-2">
            {after.items.map((item) => (
              <div key={item.title}>
                <dt className="section-title">{item.title}</dt>
                <dd className="muted mt-1 max-w-[34em]">{item.body}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="border-line-soft border-t" aria-labelledby="comments-title">
        <div className={BLOCK}>
          <h2 id="comments-title" className={TITLE}>
            {comments.title}
          </h2>
          <p className="muted mt-2 mb-8 max-w-[40em]">{comments.body}</p>
          <UseCases />
        </div>
      </section>

      <section className="border-line-soft border-t bg-surface" aria-labelledby="faq-title">
        <div className={BLOCK}>
          <h2 id="faq-title" className={TITLE}>
            常見問題
          </h2>
          <dl className="mt-8 grid gap-x-14 gap-y-7 md:grid-cols-2">
            {site.faq.map((item) => (
              <div key={item.q}>
                <dt className="font-bold">{item.q}</dt>
                <dd className="muted mt-1">{item.a}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
      <SignUpBand title={site.start.title} body={site.start.body} />
    </SiteShell>
  );
}
