import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CampaignEditor, type CampaignDraft } from "@/components/campaign-editor";
import { EmptyState, PageHeader, PageSkeleton } from "@/components/page";
import { requireContext } from "@/lib/auth";
import { loadEditorOptions } from "@/lib/campaign-editor-data";

export const metadata: Metadata = { title: "建立留言回覆" };

async function Content({ searchParams }: { searchParams: PageProps<"/app/campaigns/new">["searchParams"] }) {
  const [ctx, params] = await Promise.all([requireContext(), searchParams]);
  const { channels, pages, flows } = await loadEditorOptions(ctx);

  if (channels.length === 0) {
    return (
      <EmptyState
        title="先加入一個社群帳號"
        action={
          <Link href="/app/channels" className="btn btn-primary">
            前往社群帳號
          </Link>
        }
      >
        留言回覆要用在某個 Instagram 帳號或 Facebook 粉專底下。還沒有真實帳號也可以先建立模擬帳號。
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
    publicReplies: ["已私訊你囉，請查看訊息"],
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
      <PageHeader title="建立留言回覆" description="照順序設定：什麼留言會觸發、要不要公開回覆、要私訊什麼。" />
      <Suspense fallback={<PageSkeleton />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </>
  );
}
