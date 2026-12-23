import Link from "next/link";
import { PlanComparison } from "@/components/plan-comparison";
import { SignUpBand, WRAP } from "@/components/site/feature-page";
import { rich } from "@/components/site/rich-text";
import { SiteShell } from "@/components/site/shell";
import { PLANS } from "@/lib/plans";
import { publicMetadata } from "@/lib/site";

const { free } = PLANS;
const n = (value: number | null) => (value ?? 0).toLocaleString("zh-TW");

export const metadata = publicMetadata({
  path: "/pricing",
  title: "方案與價格",
  description: `聊熟的免費方案可以同時上線 ${n(free.livePages)} 個活動，每月 ${n(free.monthlyEntries)} 筆登記、${n(free.monthlyEmails)} 封電子報，不用綁信用卡。`,
  image: "pricing",
});

const FAQ = [
  { q: "免費方案有使用期限嗎？", a: "沒有。每月的登記、電子報和 AI 次數在 1 日重新計算；同時上線的活動和粉絲名單是總數上限。用完只會暫停對應的功能，不會自動收費。" },
  { q: "現在可以付費升級嗎？", a: "還不行。付費方案還沒開放，表上是暫定價格，正式收費前可能調整。" },
  { q: "三種活動都包含在免費方案嗎？", a: "是。[線上抽獎](/online-draw)、[互動測驗](/quiz)和[限時領取](/gift)都能用，差別只在額度。" },
  { q: "LINE 的訊息費用包含在內嗎？", a: "沒有。LINE 官方帳號的訊息費用由你直接付給 LINE，依 LINE 的方案計算。" },
  { q: "表上的留言私訊現在能用嗎？", a: "Instagram 與 Facebook 的留言回覆還在等平台審查，尚未開通。現在可以先用模擬帳號設定好。" },
  { q: "額度用完，名單會不見嗎？", a: "不會。名單和活動都會保留，也可以隨時匯出。" },
];

export default function PricingPage() {
  return (
    <SiteShell>
      <section className={`${WRAP} pt-10 pb-14 md:pt-16 md:pb-20`}>
        <h1 className="h-display text-[2.2rem] text-balance md:text-[3rem]">免費就能開始</h1>
        <p className="mt-5 max-w-[38em] text-[1.08rem] leading-[1.8]">
          免費方案可以同時上線 {n(free.livePages)} 個活動，每月收 {n(free.monthlyEntries)} 筆登記、寄 {n(free.monthlyEmails)} 封電子報，名單可以放 {n(free.fans)} 位粉絲。不用綁信用卡，也沒有使用期限。
        </p>
        <Link href="/signup" className="btn btn-primary mt-7 h-11 px-6 text-base">
          免費註冊
        </Link>
        <div className="mt-12">
          <PlanComparison />
        </div>
      </section>
      <section className="border-line-soft border-t bg-surface" aria-labelledby="faq-title">
        <div className={`${WRAP} py-14 md:py-20`}>
          <h2 id="faq-title" className="h-display text-[1.75rem]">
            關於費用
          </h2>
          <dl className="mt-6 grid gap-x-14 gap-y-7 md:grid-cols-2">
            {FAQ.map((item) => (
              <div key={item.q}>
                <dt className="font-bold">{item.q}</dt>
                <dd className="legal muted mt-1">{rich(item.a)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
      <SignUpBand title="先做一個活動看看" body="用不用得上，做完一個就知道了。" />
    </SiteShell>
  );
}
