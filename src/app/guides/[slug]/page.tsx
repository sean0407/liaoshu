import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Article } from "@/components/site/article";
import { rich, Sections } from "@/components/site/rich-text";
import { FEATURE_PAGES } from "@/content/site-pages";
import { visibleGuides } from "@/lib/guides";
import { publicMetadata } from "@/lib/site";

// 建置時只產生已核准的文章；其他網址，包含初稿，直接 404
export const dynamicParams = false;
export const generateStaticParams = () => visibleGuides().map(({ slug }) => ({ slug }));

const find = async (params: PageProps<"/guides/[slug]">["params"]) => {
  const { slug } = await params;
  return visibleGuides().find((guide) => guide.slug === slug) ?? notFound();
};

const imageOf = (feature: string) => FEATURE_PAGES.find((page) => page.path === feature)?.image;

export async function generateMetadata({ params }: PageProps<"/guides/[slug]">): Promise<Metadata> {
  const guide = await find(params);
  return publicMetadata({ path: `/guides/${guide.slug}`, title: guide.title, description: guide.description, image: imageOf(guide.feature), type: "article" });
}

export default async function GuidePage({ params }: PageProps<"/guides/[slug]">) {
  const guide = await find(params);
  const feature = FEATURE_PAGES.find((page) => page.path === guide.feature);
  return (
    <Article
      back={{ href: "/guides", label: "粉絲互動教學" }}
      title={guide.title}
      lead={rich(guide.lead)}
      note={guide.approved ? <p className="faint mt-3 text-[0.9rem]">更新於 {guide.approved.replaceAll("-", "/")}</p> : <p className="notice notice-warn mt-4">初稿，還沒核准。只有本機開發時看得到。</p>}
      foot={
        feature ? (
          <>
            <p className="section-title">{feature.label}</p>
            <p className="muted mt-1">{feature.short}</p>
            <Link href={feature.path} className="btn mt-4">
              看怎麼做
            </Link>
          </>
        ) : null
      }
    >
      <Sections sections={guide.sections} />
    </Article>
  );
}
