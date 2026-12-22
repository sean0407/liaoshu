import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CampaignEditor, type CampaignDraft } from "@/components/campaign-editor";
import { EmptyState, PageHeader, PageSkeleton } from "@/components/page";
import { requireContext } from "@/lib/auth";
import { loadEditorOptions } from "@/lib/campaign-editor-data";

export const metadata: Metadata = { title: "建立留言活動" };

async function Content() {
  const ctx = await requireContext();
  const { channels, flows } = await loadEditorOptions(ctx);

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
        活動要掛在某個 Instagram 帳號或 Facebook 粉專底下。還沒有真實帳號也可以先建立模擬帳號。
      </EmptyState>
    );
  }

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
    flowId: flows[0]?.id ?? null,
    oncePerUser: true,
    startsAt: null,
    endsAt: null,
  };

  return <CampaignEditor initial={initial} channels={channels} flows={flows} />;
}

export default function NewCampaignPage() {
  return (
    <>
      <PageHeader title="建立留言活動" description="照順序設定：什麼留言會觸發、要不要公開回覆、要私訊什麼。" />
      <Suspense fallback={<PageSkeleton />}>
        <Content />
      </Suspense>
    </>
  );
}
