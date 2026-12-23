import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { ContactEmail } from "@/components/legal-page";

// 對外頁面與說明中心共用的文字格式。
// 段落是字串，條列是字串陣列，依序操作用 { steps }。可用的記號：**粗體**、[文字](網址)、{email}（客服信箱）。

export type Block = string | string[] | { steps: string[]; start?: number };
export type Section = { title?: string; blocks: Block[] };

export function rich(text: string): ReactNode[] {
  return text.split(/(\*\*.+?\*\*|\[[^\]]+\]\([^)]+\)|\{email\})/).map((part, i) => {
    if (part === "{email}") return <ContactEmail key={i} />;
    if (part.startsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (!link) return part;
    const [, label, href] = link;
    return href.startsWith("/") ? (
      <Link key={i} href={href}>
        {label}
      </Link>
    ) : (
      <a key={i} href={href} target="_blank" rel="noopener">
        {label}
      </a>
    );
  });
}

export function Blocks({ blocks }: { blocks: Block[] }) {
  return blocks.map((block, i) => {
    if (typeof block === "string") return <p key={i}>{rich(block)}</p>;
    const items = (Array.isArray(block) ? block : block.steps).map((item) => <li key={item}>{rich(item)}</li>);
    return Array.isArray(block) ? (
      <ul key={i}>{items}</ul>
    ) : (
      <ol key={i} start={block.start}>
        {items}
      </ol>
    );
  });
}

export function Sections({ sections }: { sections: Section[] }) {
  return sections.map((section, i) => (
    <Fragment key={section.title ?? i}>
      {section.title ? <h2>{section.title}</h2> : null}
      <Blocks blocks={section.blocks} />
    </Fragment>
  ));
}
