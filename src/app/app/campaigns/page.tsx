import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { setCampaignStatusAction } from "@/app/actions/campaigns";
import { TryOutButton } from "@/components/channel-forms";
import { ActionButton } from "@/components/form-bits";
import { Keywords, List, ListItem } from "@/components/list";
import { ChannelName, EmptyState, PageHeader, PageSkeleton } from "@/components/page";
import { t } from "@/i18n/app";
import { requireContext } from "@/lib/auth";
import { must, mustCount } from "@/lib/db/must";

export const metadata: Metadata = { title: t.nav.campaigns };

const STATUS: Record<string, { label: string; className: string }> = {
  active: { label: "啟用中", className: "status status-on" },
  paused: { label: "已暫停", className: "status status-warn" },
  draft: { label: "草稿", className: "status" },
};

async function Content() {
  const ctx = await requireContext();
  const [campaigns, channelCount] = await Promise.all([
    ctx.db
      .from("campaigns")
      .select(
        "id, name, status, match_mode, keywords, post_scope, public_reply_enabled, flow_id, channels (name, platform, mode), flows (name), page:activity_pages!campaigns_page_fk (title)",
      )
      .order("created_at", { ascending: false })
      .limit(100)
      .then(must),
    ctx.db.from("channels").select("id", { count: "exact", head: true }).in("platform", ["instagram", "facebook"]).then(mustCount),
  ]);
  const list = campaigns;
  const counts = await Promise.all(
    list.map((c) =>
      ctx.db.from("campaign_hits").select("id", { count: "exact", head: true }).eq("campaign_id", c.id).then(mustCount),
    ),
  );
  const activeCount = list.filter((c) => c.status === "active").length;

  return (
    <>
      <PageHeader
        title={t.nav.campaigns}
        description="有人在貼文留下關鍵字，就公開回覆，再把活動私訊給他。"
        actions={
          channelCount > 0 ? (
            <>
              <Link href="/app/campaigns/comments" className="btn">
                {t.comments.title}
              </Link>
              <Link href="/app/campaigns/new" className="btn btn-primary">
                建立留言回覆
              </Link>
            </>
          ) : null
        }
      />

      {channelCount === 0 ? (
        <EmptyState
          title={t.tryOut.title}
          action={<TryOutButton next="/app/campaigns/new" />}
        >
          {t.tryOut.campaigns}
        </EmptyState>
      ) : list.length === 0 ? (
        <EmptyState
          title="還沒有留言回覆"
          action={
            <Link href="/app/campaigns/new" className="btn btn-primary">
              建立第一組
            </Link>
          }
        >
          例如：貼文底下留言「+1」，就公開回覆「已私訊你囉」，並私訊對方團購連結。
        </EmptyState>
      ) : (
        <>
          <List label={t.nav.campaigns}>
            {list.map((campaign, index) => {
              const status = STATUS[campaign.status] ?? STATUS.draft;
              const replies = [campaign.public_reply_enabled ? "公開回覆" : null, campaign.page ? `私訊活動「${campaign.page.title}」` : campaign.flows ? `私訊流程「${campaign.flows.name}」` : null].filter(Boolean);
              return (
                <ListItem
                  key={campaign.id}
                  title={
                    <Link href={`/app/campaigns/${campaign.id}`} className="underline-offset-2 hover:underline">
                      {campaign.name}
                    </Link>
                  }
                  status={<span className={status.className}>{status.label}</span>}
                  actions={
                    <>
                      <ActionButton action={setCampaignStatusAction.bind(null, campaign.id, campaign.status === "active" ? "paused" : "active")}>{campaign.status === "active" ? "暫停" : "啟用"}</ActionButton>
                      <Link href={`/app/campaigns/${campaign.id}`} className="btn btn-sm">
                        {t.pages.edit}
                      </Link>
                    </>
                  }
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {campaign.match_mode === "any" ? <span>任何留言</span> : <Keywords words={campaign.keywords} />}
                    <span className="muted">{campaign.post_scope === "all" ? "全部貼文" : "指定貼文"}</span>
                  </div>
                  <p>{replies.length > 0 ? replies.join("、") : "還沒設定要回什麼"}</p>
                  <p className="muted flex flex-wrap gap-x-4">
                    {campaign.channels ? <ChannelName channel={campaign.channels} /> : null}
                    <span>已回覆 {counts[index].toLocaleString("zh-TW")} 則</span>
                  </p>
                </ListItem>
              );
            })}
          </List>
          <p className="faint mt-4 text-[0.84rem]">
            {ctx.plan.name}可同時啟用{" "}
            {ctx.plan.activeCampaigns === null ? "不限數量的留言回覆" : `${ctx.plan.activeCampaigns} 組留言回覆`}，目前啟用 {activeCount} 組。
          </p>
        </>
      )}
    </>
  );
}

export default function CampaignsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}
