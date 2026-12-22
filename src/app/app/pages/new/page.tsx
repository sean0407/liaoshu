import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader, PageSkeleton } from "@/components/page";
import { PageEditor } from "@/components/pages/page-editor";
import { t } from "@/i18n/app";
import { requireContext } from "@/lib/auth";
import { newDraft } from "@/lib/pages/draft";

export const metadata: Metadata = { title: t.editor.newTitle };

async function Content() {
  const ctx = await requireContext();
  return <PageEditor initial={newDraft(ctx.workspace.name)} />;
}

export default function NewPagePage() {
  return (
    <>
      <PageHeader title={t.editor.newTitle} />
      <Suspense fallback={<PageSkeleton />}>
        <Content />
      </Suspense>
    </>
  );
}
