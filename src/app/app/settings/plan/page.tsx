import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader, PageSkeleton } from "@/components/page";
import { PlanComparison } from "@/components/plan-comparison";
import { t } from "@/i18n/app";
import { requireContext } from "@/lib/auth";

export const metadata: Metadata = { title: t.nav.plan };

async function Content() {
  const ctx = await requireContext();
  return (
    <>
      <PageHeader title={t.nav.plan} description={`目前是${ctx.plan.name}。`} />
      <section aria-label="方案比較">
        <PlanComparison current={ctx.plan.id} />
        <p className="mt-3 max-w-2xl text-[0.93rem]">{t.limits.note}</p>
        <p className="mt-2 max-w-2xl text-[0.93rem]">
          升級或變更方案請聯絡我們，確認後會由我們替你調整，目前不需要在線上付款。
        </p>
      </section>
    </>
  );
}

export default function PlanPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}
