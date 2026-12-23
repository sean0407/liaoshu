import { notFound } from "next/navigation";
import { GuideList, WRAP } from "@/components/site/feature-page";
import { SiteShell } from "@/components/site/shell";
import { visibleGuides } from "@/lib/guides";
import { publicMetadata } from "@/lib/site";

export const metadata = publicMetadata({
  path: "/guides",
  title: "粉絲互動教學",
  description: "給創作者和小品牌的教學：線上抽獎、互動測驗、活動點子，以及怎麼把粉絲留在 LINE 與 Email 名單。",
});

export default function GuidesPage() {
  const guides = visibleGuides();
  // 還沒有核准的文章時，這一頁不存在
  if (guides.length === 0) notFound();
  return (
    <SiteShell>
      <div className={`${WRAP} py-10 md:py-16`}>
        <h1 className="h-display text-[2.2rem] md:text-[3rem]">粉絲互動教學</h1>
        <p className="muted mt-3 max-w-[36em]">從想點子、寫規則到活動結束後怎麼聯絡，一步一步來。</p>
        <GuideList guides={guides} />
      </div>
    </SiteShell>
  );
}
