import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { formatDateTime, PageHeader, PageSkeleton } from "@/components/page";
import { FanHarvest, type FanSummary } from "@/components/pages/fan-harvest";
import { t } from "@/i18n/app";
import { requireContext } from "@/lib/auth";
import { pageRoom } from "@/lib/limits";
import { countOpenPages } from "@/lib/pages/lists";
import { monthStartIso, PAGE_AI_MONTHLY, weekStartIso, withinLimit } from "@/lib/plans";
import { getMonthlyUsage } from "@/lib/usage";

export const metadata: Metadata = { title: t.overview };

function Usage({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const ratio = limit ? Math.min(1, used / limit) : 0;
  const near = limit !== null && ratio >= 0.8;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-[0.9rem]">
        <span>{label}</span>
        <span className={`shrink-0 ${near ? "font-medium text-alert" : "muted"}`}>
          {used.toLocaleString("zh-TW")}／{limit === null ? "不限" : limit.toLocaleString("zh-TW")}
        </span>
      </div>
      {limit !== null ? (
        <div className="bg-line-soft mt-1.5 h-1.5 overflow-hidden rounded-full" role="presentation">
          <div className={`h-full rounded-full ${near ? "bg-alert" : "bg-jade"}`} style={{ width: `${Math.max(2, ratio * 100)}%` }} />
        </div>
      ) : null}
    </div>
  );
}

async function Content() {
  const ctx = await requireContext();
  const since = monthStartIso();
  const db = ctx.db;
  const count = (query: PromiseLike<{ count: number | null }>) => query.then((r) => r.count ?? 0);

  const [setup, activeCampaigns, triggers, publicReplies, dms, usage, newContacts, waiting, recent, fans, pages, livePages, emails, room] = await Promise.all([
    db.rpc("setup_steps", { p_workspace: ctx.workspace.id }).single(),
    count(db.from("campaigns").select("id", { count: "exact", head: true }).eq("status", "active")),
    count(db.from("campaign_hits").select("id", { count: "exact", head: true }).gte("created_at", since)),
    count(
      db
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("kind", "public_reply")
        // 真人在 Threads 的回覆不算自動回覆
        .neq("source", "agent")
        .in("status", ["sent", "simulated"])
        .gte("created_at", since),
    ),
    count(
      db
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("direction", "out")
        .in("kind", ["dm", "private_reply"])
        .in("status", ["sent", "simulated"])
        .gte("created_at", since),
    ),
    // 方案額度只計真實帳號，模擬帳號的測試不算。
    getMonthlyUsage(db, ctx.workspace.id),
    count(db.from("contacts").select("id", { count: "exact", head: true }).gte("created_at", since)),
    count(db.from("contacts").select("id", { count: "exact", head: true }).not("waiting_since", "is", null)),
    db
      .from("campaign_hits")
      .select("id, created_at, campaigns (id, name), contacts (username, display_name)")
      .order("created_at", { ascending: false })
      .limit(8)
      .then((r) => r.data ?? []),
    db.rpc("fan_summary", { p_workspace: ctx.workspace.id, p_since: weekStartIso() }),
    count(db.from("activity_pages").select("id", { count: "exact", head: true }).eq("workspace_id", ctx.workspace.id)),
    countOpenPages(db, ctx.workspace.id),
    db.rpc("monthly_emails", { p_workspace: ctx.workspace.id, p_since: since }).then((r) => r.data ?? 0),
    pageRoom(db, ctx.workspace.id),
  ]);

  // 讀不到進度時不顯示步驟，免得把做完的說成沒做
  const steps = setup.data
    ? [
        { ...t.home.steps.activity, done: setup.data.activity, href: pages > 0 ? "/app/pages" : "/app/pages/new" },
        { ...t.home.steps.fan, done: setup.data.fan, href: "/app/pages" },
        { ...t.home.steps.channel, done: setup.data.channel, href: "/app/channels" },
        { ...t.home.steps.autoReply, done: setup.data.auto_reply, href: "/app/campaigns" },
      ]
    : [];
  const setupDone = steps.every((s) => s.done);
  // 還沒用到的功能不放一整排 0：沒設定過自動回覆就不顯示它的數字，剛開始時連用量也不顯示，只給下一步
  const autoReply = !setup.data || setup.data.auto_reply || triggers > 0 || newContacts > 0 || recent.length > 0;
  const fresh = !autoReply && !setup.data?.activity && !setup.data?.fan;

  const figures = [
    { label: "留言觸發", value: triggers },
    { label: "公開回覆", value: publicReplies },
    { label: "私訊送出", value: dms },
    { label: "新增顧客", value: newContacts },
  ];

  return (
    <>
      <PageHeader
        title={t.overview}
        description={ctx.workspace.name}
        actions={
          pages > 0 ? (
            <Link href="/app/pages/new" className="btn btn-primary">
              {t.home.newPage}
            </Link>
          ) : null
        }
      />

      {fans.error ? (
        <p role="alert" className="notice notice-error mb-8">
          {t.home.error}
        </p>
      ) : pages === 0 && (fans.data as FanSummary).total === 0 ? (
        <section className="panel mb-8 p-5 sm:p-7">
          <h2 className="h-display text-[1.6rem] text-balance sm:text-[2rem]">{t.home.startTitle}</h2>
          <p className="muted mt-1.5 max-w-[36em]">{t.home.startBody}</p>
          <Link href="/app/pages/new" className="btn btn-primary mt-5">
            {t.home.startCta}
          </Link>
        </section>
      ) : (
        <FanHarvest summary={fans.data as FanSummary} />
      )}

      {!withinLimit(ctx.plan.monthlyEntries, room.entries) || !withinLimit(ctx.plan.fans, room.fans) ? (
        <p role="status" className="notice notice-warn mb-6">
          {t.limits.fullPages}
        </p>
      ) : null}

      {waiting > 0 ? (
        <Link href="/app/inbox" className="notice notice-warn mb-6 block">
          {t.inbox.home(waiting)}
        </Link>
      ) : null}

      {!setupDone ? (
        <section className="panel mb-8 p-5">
          <h2 className="section-title">{t.home.stepsTitle}</h2>
          <ol className="mt-3 space-y-2.5">
            {steps.map((step, index) => (
              <li key={step.label} className="flex items-start gap-3">
                <span
                  className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[0.8rem] font-medium ${
                    step.done ? "bg-jade text-white" : "border-line border bg-surface text-ink-soft"
                  }`}
                  aria-hidden="true"
                >
                  {step.done ? "✓" : index + 1}
                </span>
                <span>
                  <Link href={step.href} className={`font-medium underline-offset-2 hover:underline ${step.done ? "text-ink-soft line-through" : ""}`}>
                    {step.label}
                  </Link>
                  <span className="muted block text-[0.86rem]">{step.hint}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {autoReply ? (
        <section className="mb-8">
          <h2 className="section-title mb-2">{t.home.autoReplyMonth}</h2>
          <dl className="border-line grid grid-cols-2 overflow-hidden rounded-[var(--radius-panel)] border bg-surface md:grid-cols-4">
            {figures.map((f, i) => (
              <div key={f.label} className={`border-line-soft px-5 py-4 ${i % 2 === 1 ? "border-l" : ""} ${i >= 2 ? "border-t md:border-t-0" : ""} md:border-l md:first:border-l-0`}>
                <dt className="muted text-[0.86rem]">{f.label}</dt>
                <dd className="h-display mt-0.5 text-3xl">{f.value.toLocaleString("zh-TW")}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      {fresh ? null : (
        <div className={`grid gap-6 ${autoReply ? "md:grid-cols-[1.6fr_1fr]" : ""}`}>
          {autoReply ? (
            <section>
              <h2 className="section-title mb-2">最近觸發的留言</h2>
              <div className="panel relative overflow-x-auto">
                {recent.length === 0 ? (
                  <p className="muted px-5 py-8 text-center text-[0.93rem]">還沒有回覆過留言。</p>
                ) : (
                  <table className="table">
                    <tbody>
                      {recent.map((hit) => (
                        <tr key={hit.id}>
                          <td className="font-medium">{hit.contacts?.display_name || hit.contacts?.username || "顧客"}</td>
                          <td>
                            {hit.campaigns ? (
                              <Link href={`/app/campaigns/${hit.campaigns.id}`} className="underline-offset-2 hover:underline">
                                {hit.campaigns.name}
                              </Link>
                            ) : null}
                          </td>
                          <td className="muted text-right whitespace-nowrap">{formatDateTime(hit.created_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </section>
          ) : null}

          <section>
            <h2 className="section-title mb-2">本月用量（{ctx.plan.name}）</h2>
            <div className="panel space-y-4 p-5">
              <Usage label={t.limits.usage.livePages} used={livePages} limit={ctx.plan.livePages} />
              <Usage label={t.limits.usage.entries} used={room.entries} limit={ctx.plan.monthlyEntries} />
              <Usage label={t.limits.usage.fans} used={room.fans} limit={ctx.plan.fans} />
              <Usage label={t.limits.usage.emails} used={emails} limit={ctx.plan.monthlyEmails} />
              <Usage label={t.limits.usage.triggers} used={usage.triggerLive} limit={ctx.plan.monthlyTriggers} />
              <Usage label={t.limits.usage.campaigns} used={activeCampaigns} limit={ctx.plan.activeCampaigns} />
              <Usage label={t.limits.usage.ai} used={usage.aiLive} limit={ctx.plan.monthlyAiReplies} />
              <Usage label={t.limits.usage.pageAi} used={usage.pageAi} limit={PAGE_AI_MONTHLY} />
              <p className="muted text-[0.86rem]">{t.limits.note}</p>
              <Link href="/app/settings" className="inline-block text-[0.88rem] font-medium text-jade-deep underline underline-offset-2">
                查看方案
              </Link>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}
