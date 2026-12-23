import Link from "next/link";
import { PlanSlider } from "@/components/home/plan-slider";
import { Playground } from "@/components/home/playground";
import { Faq } from "@/components/site/faq";
import { themeOf, WRAP } from "@/components/site/feature-page";
import { SiteShell } from "@/components/site/shell";
import { FEATURE_PAGES } from "@/content/site-pages";
import { site } from "@/i18n/site";
import { BRAND } from "@/lib/brand";
import { publicMetadata, siteUrl } from "@/lib/site";

// 產品首頁。純靜態：不讀 cookies、不查資料庫。

export const metadata = publicMetadata({ path: "/", title: `${BRAND.name}｜${BRAND.tagline}`, description: "給創作者和小品牌的粉絲互動工具：做線上抽獎、互動測驗和限時領取活動，把粉絲留在 LINE 與 Email 名單，之後還能再聯絡。免費就能開始。", absolute: true });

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
      <Playground />
      <section className={`${WRAP} py-12 md:py-20`} aria-labelledby="kinds-title">
        <h2 id="kinds-title" className="h-display text-[1.75rem] md:text-[2rem]">
          先玩玩看
        </h2>
        <ul className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
          {FEATURE_PAGES.map((page) => (
            <li key={page.path}>
              <Link href={page.path} className="kind-tile" data-theme={themeOf(page)}>
                {page.label}
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <section className="bg-surface">
        <div className={`${WRAP} grid gap-x-16 gap-y-12 py-12 md:grid-cols-2 md:py-20`}>
          <PlanSlider />
          <Faq items={site.faq} />
        </div>
      </section>
    </SiteShell>
  );
}
