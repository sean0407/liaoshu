import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CampaignEditor, type CampaignDraft } from "@/components/campaign-editor";
import { PageSkeleton } from "@/components/page";
import { requireContext } from "@/lib/auth";
import { loadEditorOptions } from "@/lib/campaign-editor-data";

export const metadata: Metadata = { title: "編輯留言回覆" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATUS: Record<string, { label: string; className: string }> = {
  active: { label: "啟用中", className: "status status-on" },
  paused: { label: "已暫停", className: "status status-warn" },
  draft: { label: "草稿", className: "status" },
};

const SAVED: Record<string, string> = { active: "已儲存並啟用。", draft: "已儲存。還沒有啟用，粉絲留言不會收到回覆。" };

async function Content({ params, searchParams }: PageProps<"/app/campaigns/[id]">) {
  const [ctx, { id }, { saved }] = await Promise.all([requireContext(), params, searchParams]);
  if (!UUID.test(id)) notFound();

  const [{ data: campaign }, options, { count: hits }] = await Promise.all([
    ctx.db.from("campaigns").select("*").eq("id", id).maybeSingle(),
    loadEditorOptions(ctx),
    ctx.db.from("campaign_hits").select("id", { count: "exact", head: true }).eq("campaign_id", id),
  ]);
  if (!campaign) notFound();

  const initial: CampaignDraft = {
    id: campaign.id,
    status: campaign.status,
    channelId: campaign.channel_id,
    name: campaign.name,
    postScope: campaign.post_scope === "specific" ? "specific" : "all",
    postIds: campaign.post_ids,
    matchMode: campaign.match_mode as CampaignDraft["matchMode"],
    keywords: campaign.keywords,
    excludeKeywords: campaign.exclude_keywords,
    minMentions: campaign.min_mentions,
    publicReplyEnabled: campaign.public_reply_enabled,
    publicReplies: campaign.public_replies,
    flowId: campaign.flow_id,
    pageId: campaign.page_id,
    dmText: campaign.dm_text,
    oncePerUser: campaign.once_per_user,
    startsAt: campaign.starts_at,
    endsAt: campaign.ends_at,
  };
  const status = STATUS[campaign.status] ?? STATUS.draft;

  return (
    <>
      <header className="mb-6">
        <Link href="/app/campaigns" className="muted text-[0.88rem] underline underline-offset-2">
          回到留言回覆
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="page-title min-w-0 [overflow-wrap:anywhere]">{campaign.name}</h1>
          <span className={status.className}>{status.label}</span>
        </div>
      </header>
      <CampaignEditor initial={initial} channels={options.channels} pages={options.pages} flows={options.flows} hits={hits ?? 0} notice={typeof saved === "string" ? SAVED[saved] : undefined} />
    </>
  );
}

export default function CampaignPage(props: PageProps<"/app/campaigns/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}
