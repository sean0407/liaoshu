import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { ContactEmail, operatorName } from "@/components/legal-page";
import { LegalPage } from "@/components/site/legal-article";
import { privacy, type LegalBlock } from "@/i18n/privacy";
import { BRAND, LEGAL } from "@/lib/brand";
import { publicMetadata } from "@/lib/site";

export const metadata = publicMetadata({ path: "/privacy", title: privacy.title, description: "聊熟蒐集哪些商家與粉絲的資料、怎麼使用、和誰分享、保存多久，以及怎麼查詢或刪除。" });

/** 把文字裡的記號換成粗體、聯絡信箱與連結 */
function rich(text: string): ReactNode[] {
  return text.split(/(\*\*.+?\*\*|\{email\}|\{deletion\}|\{mine\})/).map((part, i) => {
    if (part === "{email}") return <ContactEmail key={i} />;
    if (part === "{deletion}") {
      return (
        <Link key={i} href="/data-deletion">
          {privacy.deletionLink}
        </Link>
      );
    }
    if (part === "{mine}") {
      return (
        <Link key={i} href="/me">
          {privacy.mineLink}
        </Link>
      );
    }
    return part.startsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : part;
  });
}

function Block({ block }: { block: LegalBlock }) {
  if (typeof block === "string") return <p>{rich(block)}</p>;
  return (
    <ul>
      {block.map((item) => (
        <li key={item}>{rich(item)}</li>
      ))}
    </ul>
  );
}

export default function PrivacyPage() {
  const sections = privacy.sections({
    brand: BRAND.name,
    operator: operatorName,
    region: LEGAL.dataRegion ?? privacy.regionMissing,
    mailProvider: LEGAL.mailProvider ?? privacy.mailProviderMissing,
  });
  return (
    <LegalPage title={privacy.title}>
      {sections.map((section, i) => (
        <Fragment key={section.title ?? i}>
          {section.title ? <h2>{section.title}</h2> : null}
          {section.blocks.map((block, j) => (
            <Block key={j} block={block} />
          ))}
        </Fragment>
      ))}
    </LegalPage>
  );
}
