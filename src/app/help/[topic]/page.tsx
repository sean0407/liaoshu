import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Article } from "@/components/site/article";
import { rich, Sections } from "@/components/site/rich-text";
import { HELP } from "@/content/help";
import { publicMetadata } from "@/lib/site";

// 建置時全部產生；不在清單裡的網址直接 404
export const dynamicParams = false;
export const generateStaticParams = () => HELP.map(({ slug }) => ({ topic: slug }));

const find = async (params: PageProps<"/help/[topic]">["params"]) => {
  const { topic } = await params;
  return HELP.find((item) => item.slug === topic) ?? notFound();
};

export async function generateMetadata({ params }: PageProps<"/help/[topic]">): Promise<Metadata> {
  const topic = await find(params);
  return publicMetadata({ path: `/help/${topic.slug}`, title: topic.title, description: topic.answer, image: "help" });
}

export default async function HelpTopicPage({ params }: PageProps<"/help/[topic]">) {
  const topic = await find(params);
  const related = HELP.filter((item) => item.group === topic.group && item !== topic);
  return (
    <Article
      back={{ href: "/help", label: "說明中心" }}
      title={topic.title}
      lead={rich(topic.answer)}
      foot={
        <>
          <p className="section-title">相關說明</p>
          <ul className="mt-2 space-y-1">
            {[...related.map((item) => ({ href: `/help/${item.slug}`, label: item.title })), { href: "/help/contact", label: "沒有找到答案，寫信給客服" }].map((link) => (
              <li key={link.href}>
                <Link href={link.href} className="inline-block py-1 text-jade-deep underline underline-offset-4">
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </>
      }
    >
      <Sections sections={topic.sections} />
    </Article>
  );
}
