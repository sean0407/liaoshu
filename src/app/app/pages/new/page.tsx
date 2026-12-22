import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader, PageSkeleton } from "@/components/page";
import { PageStart } from "@/components/pages/page-start";
import { t } from "@/i18n/app";
import { aiConfigured } from "@/lib/ai/claude";
import { WISH_MAX } from "@/lib/ai/page";
import { requireContext } from "@/lib/auth";
import { TEMPLATE_LIMITS } from "@/lib/pages/template";
import { PAGE_AI_MONTHLY } from "@/lib/plans";
import { getMonthlyUsage } from "@/lib/usage";

export const metadata: Metadata = { title: t.start.title };

async function Content() {
  const { db, workspace } = await requireContext();
  const ready = aiConfigured();
  const used = ready ? (await getMonthlyUsage(db, workspace.id)).pageAi : 0;
  return <PageStart ai={{ ready, left: Math.max(PAGE_AI_MONTHLY - used, 0), limit: PAGE_AI_MONTHLY }} limits={{ wish: WISH_MAX, ...TEMPLATE_LIMITS }} />;
}

export default function NewPagePage() {
  return (
    <>
      <PageHeader title={t.start.title} />
      <Suspense fallback={<PageSkeleton />}>
        <Content />
      </Suspense>
    </>
  );
}
