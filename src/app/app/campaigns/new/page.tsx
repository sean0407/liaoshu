import type { Metadata } from "next";
import { Suspense } from "react";
import { CampaignEditor, type CampaignDraft } from "@/components/campaign-editor";
import { DEFAULT_REPLY } from "@/lib/reply-promise";
import { TryOutButton } from "@/components/channel-forms";
import { EmptyState, PageHeader, PageSkeleton } from "@/components/page";
import { t } from "@/i18n/app";
import { requireContext } from "@/lib/auth";
import { loadEditorOptions } from "@/lib/campaign-editor-data";

export const metadata: Metadata = { title: "建立留言回覆" };

async function Content({ searchParams }: { searchParams: PageProps<"/app/campaigns/new">["searchParams"] }) {
  const [ctx, params] = await Promise.all([requireContext(), searchParams]);
  const { channels, pages, flows } = await loadEditorOptions(ctx);

  if (channels.length === 0) {
    return (
      <EmptyState
        title={t.tryOut.title}
        action={<TryOutButton next="/app/campaigns/new" />}
      >
        {t.tryOut.campaigns}
      </EmptyState>
    );
  }

  // 從活動頁過來的，直接帶入那個活動；其他情況優先用上線中的活動。
  const page = pages.find((p) => p.id === params.page) ?? pages.find((p) => p.open);
  const initial: CampaignDraft = {
    id: null,
    status: "draft",
    channelId: channels[0].id,
    name: "",
    postScope: "all",
    postIds: [],
    matchMode: "contains_any",
    keywords: [],
    excludeKeywords: [],
    minMentions: 0,
    publicReplyEnabled: true,
    publicReplies: [page || flows.length > 0 ? DEFAULT_REPLY.withDm : DEFAULT_REPLY.withoutDm],
    flowId: page ? null : (flows[0]?.id ?? null),
    pageId: page?.id ?? null,
    dmText: "",
    oncePerUser: true,
    startsAt: null,
    endsAt: null,
  };

  return <CampaignEditor key={page?.id} initial={initial} channels={channels} pages={pages} flows={flows} />;
}

export default function NewCampaignPage({ searchParams }: PageProps<"/app/campaigns/new">) {
  return (
    <>
      <PageHeader title="建立留言回覆" />
      <Suspense fallback={<PageSkeleton />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </>
  );
}
