import Link from "next/link";
import { GuideList, WRAP } from "@/components/site/feature-page";
import { SiteShell } from "@/components/site/shell";
import { HELP, HELP_GROUPS } from "@/content/help";
import { visibleGuides } from "@/lib/guides";
import { publicMetadata } from "@/lib/site";

export const metadata = publicMetadata({
  path: "/help",
  title: "說明中心",
  description: "聊熟的使用說明：做活動、抽獎、連結 LINE 官方帳號、發消息、回覆粉絲、方案額度與帳號問題。",
  image: "help",
});

export default function HelpPage() {
  const guides = visibleGuides();
  return (
    <SiteShell>
      <div className={`${WRAP} py-10 md:py-16`}>
        <h1 className="h-display text-[2.2rem] md:text-[3rem]">說明中心</h1>
        <p className="muted mt-3 max-w-[36em]">
          找不到答案的話，<Link href="/help/contact" className="text-jade-deep underline underline-offset-4">寫信給客服</Link>。
        </p>
        <div className="mt-10 grid gap-x-14 gap-y-10 md:grid-cols-2">
          {HELP_GROUPS.map((group) => (
            <section key={group} aria-labelledby={`g-${group}`}>
              <h2 id={`g-${group}`} className="h-display text-[1.35rem]">
                {group}
              </h2>
              <ul className="border-line-soft mt-3 border-t">
                {HELP.filter((topic) => topic.group === group).map((topic) => (
                  <li key={topic.slug} className="border-line-soft border-b">
                    <Link href={`/help/${topic.slug}`} className="block py-3 font-medium underline-offset-4 hover:text-jade-deep hover:underline">
                      {topic.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        {guides.length > 0 ? (
          <section className="mt-14" aria-labelledby="guides-title">
            <h2 id="guides-title" className="h-display text-[1.75rem]">
              教學
            </h2>
            <GuideList guides={guides} />
          </section>
        ) : null}
      </div>
    </SiteShell>
  );
}
