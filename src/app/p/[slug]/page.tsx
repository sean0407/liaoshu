import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { PageChat, FanShell } from "@/components/pages/page-chat";
import { fanText } from "@/i18n/fan";
import { getPublicPage } from "@/lib/pages/entries";
import { adminDb } from "@/lib/db/client";
import { linkedFrom } from "@/lib/pages/contact-link";
import { fromCookie } from "@/lib/session-cookie";

// 粉絲打開的活動頁。草稿與不存在的網址要回 404，所以這一頁不能放 loading 或 Suspense：
// 畫面開始傳送後，狀態碼就固定是 200 了。scripts/smoke.mjs 會檢查。
const load = cache(async (slug: string) => {
  await connection(); // 是否過期要用打開當下的時間判斷，不能預先產生
  return getPublicPage(adminDb(), slug);
});

export async function generateMetadata({ params }: PageProps<"/p/[slug]">): Promise<Metadata> {
  const found = await load((await params).slug);
  if (!found) return { title: "404", robots: { index: false } };
  const { title, intro, organizer } = found.page;
  const absolute = `${title}｜${organizer}`;
  return { title: { absolute }, description: intro.slice(0, 120), openGraph: { title: absolute, description: intro.slice(0, 120) } };
}

export default async function ActivityPage({ params }: PageProps<"/p/[slug]">) {
  const found = await load((await params).slug);
  if (!found) notFound();
  const { page, open, full } = found;
  if (open && !full) {
    // 從留言後的私訊來過的瀏覽器才需要查
    const [claim] = await fromCookie.read();
    return <PageChat page={page} linked={await linkedFrom(adminDb(), page.slug, claim)} />;
  }
  const text = fanText(page.locale);
  return (
    <FanShell theme={page.theme} locale={page.locale} organizer={page.organizer} title={page.title} slug={page.slug}>
      <div className="fan-bubble fan-bubble-host">
        <p className="font-bold">{full ? text.full : text.ended}</p>
        <p className="mt-1">{full ? text.fullHint(page.organizer) : (page.draw ? text.draw : text).endedHint(page.organizer)}</p>
        {page.draw && !full ? (
          <p className="mt-2">
            <a href={`/p/${page.slug}/draw`} className="underline underline-offset-2">
              {text.proof.link}
            </a>
          </p>
        ) : null}
      </div>
    </FanShell>
  );
}
