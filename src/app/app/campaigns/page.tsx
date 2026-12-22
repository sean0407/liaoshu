import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { setCampaignStatusAction } from "@/app/actions/campaigns";
import { ActionButton } from "@/components/form-bits";
import { ChannelName, EmptyState, PageHeader, PageSkeleton } from "@/components/page";
import { t } from "@/i18n/app";
import { requireContext } from "@/lib/auth";

export const metadata: Metadata = { title: "留言回覆" };

const STATUS: Record<string, { label: string; className: string }> = {
  active: { label: "啟用中", className: "status status-on" },
  paused: { label: "已暫停", className: "status status-warn" },
  draft: { label: "草稿", className: "status" },
};

async function Content() {
  const ctx = await requireContext();
  const [{ data: campaigns }, { count: channelCount }] = await Promise.all([
    ctx.db
      .from("campaigns")
      .select(
        "id, name, status, match_mode, keywords, post_scope, public_reply_enabled, flow_id, channels (name, platform, mode), flows (name), page:activity_pages!campaigns_page_fk (title)",
      )
      .order("created_at", { ascending: false })
      .limit(100),
    ctx.db.from("channels").select("id", { count: "exact", head: true }).in("platform", ["instagram", "facebook"]),
  ]);
  const list = campaigns ?? [];
  const counts = await Promise.all(
    list.map((c) =>
      ctx.db.from("campaign_hits").select("id", { count: "exact", head: true }).eq("campaign_id", c.id),
    ),
  );
  const activeCount = list.filter((c) => c.status === "active").length;

  return (
    <>
      <PageHeader
        title="留言回覆"
        description="有人在貼文留下關鍵字，就公開回覆，再把活動私訊給他。"
        actions={
          (channelCount ?? 0) > 0 ? (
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

      {(channelCount ?? 0) === 0 ? (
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
          <section className="panel relative overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>名稱</th>
                  <th>觸發條件</th>
                  <th>回覆方式</th>
                  <th className="text-right">已回覆</th>
                  <th>狀態</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((campaign, index) => {
                  const status = STATUS[campaign.status] ?? STATUS.draft;
                  const replies = [campaign.public_reply_enabled ? "公開回覆" : null, campaign.page ? `私訊活動「${campaign.page.title}」` : campaign.flows ? `私訊流程「${campaign.flows.name}」` : null].filter(
                    Boolean,
                  );
                  return (
                    <tr key={campaign.id}>
                      <td>
                        <Link href={`/app/campaigns/${campaign.id}`} className="font-medium underline-offset-2 hover:underline">
                          {campaign.name}
                        </Link>
                        {campaign.channels ? (
                          <div className="text-[0.86rem]">
                            <ChannelName channel={campaign.channels} />
                          </div>
                        ) : null}
                      </td>
                      <td>
                        {campaign.match_mode === "any" ? (
                          <span className="muted">任何留言</span>
                        ) : (
                          <span className="flex flex-wrap gap-1">
                            {campaign.keywords.slice(0, 4).map((keyword) => (
                              <span key={keyword} className="keyword">
                                {keyword}
                              </span>
                            ))}
                            {campaign.keywords.length > 4 ? <span className="faint">等 {campaign.keywords.length} 個</span> : null}
                          </span>
                        )}
                        <div className="faint text-[0.82rem]">{campaign.post_scope === "all" ? "全部貼文" : "指定貼文"}</div>
                      </td>
                      <td className="muted">{replies.length > 0 ? replies.join("、") : "尚未設定"}</td>
                      <td className="text-right tabular-nums">{(counts[index].count ?? 0).toLocaleString("zh-TW")}</td>
                      <td>
                        <span className={status.className}>{status.label}</span>
                      </td>
                      <td className="text-right whitespace-nowrap">
                        {campaign.status === "active" ? (
                          <ActionButton action={setCampaignStatusAction.bind(null, campaign.id, "paused")}>暫停</ActionButton>
                        ) : (
                          <ActionButton action={setCampaignStatusAction.bind(null, campaign.id, "active")}>啟用</ActionButton>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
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
