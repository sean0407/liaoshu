import { redirect } from "next/navigation";
import { Suspense } from "react";
import { searchWorkspacesAction } from "@/app/actions/admin";
import { WorkspacePlanForm } from "@/components/admin-plan-form";
import { ModerationButtons } from "@/components/moderation";
import { EmptyState, formatDateTime, PageHeader, PageSkeleton } from "@/components/page";
import { pageInstead, Pager } from "@/components/pager";
import { ReleaseEmail } from "@/components/release-email";
import { t } from "@/i18n/app";
import { aiConfigured, monthlyLimit } from "@/lib/ai/claude";
import { estimateCostUsd } from "@/lib/ai/pricing";
import { requirePlatformAdmin } from "@/lib/auth";
import { readPage } from "@/lib/contact-list";
import type { Database } from "@/lib/database.types";
import { getPlan, monthStartIso, PLAN_ORDER, PLANS } from "@/lib/plans";
import { adminSearchCookie } from "@/lib/session-cookie";

const PER_PAGE = 30;
const MAX_REPORTS = 200;
const PLAN_OPTIONS = PLAN_ORDER.map((id) => ({ id, name: PLANS[id].name }));

const DATE = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", year: "numeric", month: "numeric", day: "numeric" });

const number = (value: number) => value.toLocaleString("zh-TW");
const usd = (value: number) => `US$${value.toFixed(value > 0 && value < 1 ? 4 : 2)}`;
const micro = (value: number) => usd(value / 1_000_000);

const href = (page = 1) => (page > 1 ? `/admin?page=${page}` : "/admin");

type WorkspaceRow = Database["public"]["Functions"]["platform_workspaces"]["Returns"][number];

/** 一個客戶：進度、最近使用、名單、用量，以及改方案與停用 */
function Workspace({ w }: { w: WorkspaceRow }) {
  const plan = getPlan(w.plan);
  const steps = [
    { done: w.activity, label: "活動上線" },
    { done: w.fan, label: "有粉絲" },
    { done: w.channel, label: "連結帳號" },
    { done: w.auto_reply, label: "留言自動回覆" },
  ];
  const missing = steps.filter((s) => !s.done).map((s) => s.label);
  const of = (used: number, limit: number | null) => (limit === null ? number(used) : `${number(used)}／${number(limit)}`);
  const facts = [
    { label: "設定進度", value: `${steps.length - missing.length}／${steps.length}`, note: missing.length > 0 ? `還沒：${missing.join("、")}` : "都完成了" },
    { label: "最近使用", value: formatDateTime(w.last_used) },
    { label: "本月新粉絲", value: number(w.new_fans), note: `可聯絡的共 ${number(w.fans)} 位` },
    { label: "上線中的活動", value: of(w.open_pages, plan.livePages) },
  ];
  const usage = [
    `活動登記 ${of(w.entries, plan.monthlyEntries)}`,
    `留言私訊 ${of(w.triggers, plan.monthlyTriggers)}`,
    `電子報 ${of(w.emails, plan.monthlyEmails)}`,
    `AI 回覆 ${of(w.ai_replies, plan.monthlyAiReplies)}`,
    `AI 費用 ${micro(w.ai_microusd)}`,
  ];
  return (
    <li className="px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-1">
        <p className="min-w-0 font-medium [overflow-wrap:anywhere]">{w.name}</p>
        {w.suspended_at ? <span className="status">{t.reports.suspended}</span> : null}
      </div>
      <p className="muted mt-0.5 text-[0.88rem] [overflow-wrap:anywhere]">
        {[...w.owners, `${DATE.format(new Date(w.created_at))} 加入`, plan.name].join("，")}
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        {facts.map((f) => (
          <div key={f.label} className="min-w-0">
            <dt className="muted text-[0.84rem]">{f.label}</dt>
            <dd className="font-medium">{f.value}</dd>
            {f.note ? <dd className="muted text-[0.84rem]">{f.note}</dd> : null}
          </div>
        ))}
      </dl>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-0.5 text-[0.88rem]" aria-label="本月用量">
        {usage.map((item) => (
          <li key={item} className="whitespace-nowrap">
            {item}
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-start gap-x-5 gap-y-2">
        <WorkspacePlanForm workspaceId={w.id} workspaceName={w.name} currentPlan={w.plan} plans={PLAN_OPTIONS} />
        <ModerationButtons name={w.name} actions={[{ kind: w.suspended_at ? "restore" : "suspend", id: w.id }]} />
      </div>
    </li>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/admin">["searchParams"] }) {
  // db 不受 RLS 限制，只有確認是平台管理員之後才拿得到。
  const [{ db }, params, q] = await Promise.all([requirePlatformAdmin(), searchParams, adminSearchCookie.read()]);
  const page = readPage(params.page);
  const since = monthStartIso();

  const [summary, workspaces, aiSummary, pauses, reports, blocked] = await Promise.all([
    db.rpc("platform_summary", { p_since: since }).single(),
    db.rpc("platform_workspaces", { p_since: since, p_query: q, p_limit: PER_PAGE, p_offset: (page - 1) * PER_PAGE }),
    db.rpc("ai_usage_summary", { p_since: since }),
    db.from("email_pauses").select("workspace_id, reason, paused_at, workspaces (name)").is("released_at", null).order("paused_at"),
    db
      .from("page_reports")
      .select("id, reason, detail, created_at, page:activity_pages (id, slug, title, workspace:workspaces (id, name))")
      .is("resolved_at", null)
      .order("created_at")
      .limit(MAX_REPORTS),
    db.from("activity_pages").select("id, title, blocked_at, workspace:workspaces (name)").not("blocked_at", "is", null).order("blocked_at", { ascending: false }).limit(200),
  ]);

  // 超過最後一頁時查不到總數，回到第一頁
  if (page > 1 && workspaces.data?.length === 0) redirect(href());
  const total = workspaces.data?.[0]?.total ?? 0;
  const instead = total > 0 ? pageInstead(page, total, PER_PAGE) : null;
  if (instead) redirect(href(instead));

  const aiRows = (aiSummary.data ?? []).map((row) => {
    const totals = { inputTokens: row.input_tokens, outputTokens: row.output_tokens, cacheWriteTokens: row.cache_write_tokens, cacheReadTokens: row.cache_read_tokens };
    return { ...row, cost: estimateCostUsd(row.model, totals) };
  });
  // 同一個活動的檢舉放在一起，處理一次就全部結案
  const reported = new Map<string, NonNullable<typeof reports.data>>();
  for (const report of reports.data ?? []) reported.set(report.page.id, [...(reported.get(report.page.id) ?? []), report]);

  const figures = summary.data
    ? [
        { label: "客戶", value: number(summary.data.workspaces), note: `這 7 天新增 ${number(summary.data.new_week)}` },
        { label: "這 7 天用過", value: number(summary.data.active_week), note: "打開過後台" },
        { label: "本月新粉絲", value: number(summary.data.new_fans), note: "驗證過、可以再聯絡" },
        { label: "本月 AI 費用", value: `US$${(summary.data.ai_microusd / 1_000_000).toFixed(2)}`, note: aiConfigured() ? `到 ${micro(monthlyLimit())} 自動停止` : "還沒開通 AI" },
      ]
    : null;

  return (
    <>
      <PageHeader title="平台管理" description="所有客戶的進度與用量。目前沒有線上付款，要升級或變更方案時在這裡手動調整。" />

      {figures ? (
        <dl className="border-line mb-8 grid grid-cols-2 overflow-hidden rounded-[var(--radius-panel)] border bg-surface md:grid-cols-4">
          {figures.map((f, i) => (
            <div key={f.label} className={`border-line-soft px-4 py-4 sm:px-5 ${i % 2 === 1 ? "border-l" : ""} ${i >= 2 ? "border-t md:border-t-0" : ""} md:border-l md:first:border-l-0`}>
              <dt className="muted text-[0.86rem]">{f.label}</dt>
              <dd className="h-display mt-0.5 text-[1.3rem] whitespace-nowrap sm:text-[1.6rem]">{f.value}</dd>
              <dd className="muted text-[0.84rem]">{f.note}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p role="alert" className="notice notice-error mb-8">
          平台合計沒有載入成功。請重新整理頁面再試一次。
        </p>
      )}

      <section className="mb-8">
        <h2 className="section-title mb-2">{t.reports.title}</h2>
        {reports.data?.length === MAX_REPORTS ? <p className="muted mb-2 text-[0.88rem]">檢舉很多，先列出最早的 {MAX_REPORTS} 筆，處理完會接著顯示後面的。</p> : null}
        {reports.error ? (
          <p role="alert" className="notice notice-error">
            檢舉沒有載入成功。請重新整理頁面再試一次。
          </p>
        ) : reported.size === 0 ? (
          <p className="muted text-[0.93rem]">{t.reports.none}</p>
        ) : (
          <ul className="panel divide-line-soft divide-y">
            {[...reported.values()].map((rows) => {
              const { page: activity } = rows[0];
              return (
                <li key={activity.id} className="space-y-3 px-4 py-4 sm:px-5">
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <a href={`/p/${activity.slug}`} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
                      {activity.title}
                    </a>
                    <p className="muted text-[0.88rem]">{activity.workspace.name}</p>
                    <ul className="mt-2 space-y-1 text-[0.93rem]">
                      {rows.map((row) => (
                        <li key={row.id}>
                          {DATE.format(new Date(row.created_at))} {t.reports.reasons[row.reason]}
                          {row.detail ? `：${row.detail}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <ModerationButtons
                    name={activity.title}
                    actions={[
                      { kind: "dismiss", id: activity.id },
                      { kind: "block", id: activity.id },
                      { kind: "suspend", id: activity.workspace.id },
                    ]}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {blocked.data?.length ? (
        <section className="mb-8">
          <h2 className="section-title mb-2">{t.reports.blockedTitle}</h2>
          <ul className="panel divide-line-soft divide-y">
            {blocked.data.map((activity) => (
              <li key={activity.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p className="font-medium">{activity.title}</p>
                  <p className="muted text-[0.88rem]">
                    {activity.workspace.name}，{DATE.format(new Date(activity.blocked_at!))} 停用
                  </p>
                </div>
                <ModerationButtons name={activity.title} actions={[{ kind: "unblock", id: activity.id }]} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {pauses.data?.length ? (
        <section className="mb-8">
          <h2 className="section-title mb-2">電子報暫停中</h2>
          <ul className="panel divide-line-soft divide-y">
            {pauses.data.map((pause) => (
              <li key={pause.workspace_id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p className="font-medium">{pause.workspaces.name}</p>
                  <p className="muted text-[0.88rem]">
                    {pause.reason === "complained" ? "垃圾信檢舉太多" : "退信太多"}，{DATE.format(new Date(pause.paused_at))} 開始
                  </p>
                </div>
                <div>
                  <ReleaseEmail workspaceId={pause.workspace_id} name={pause.workspaces.name} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="mb-8">
        <h2 className="section-title mb-2">客戶</h2>
        <form action={searchWorkspacesAction} role="search" className="mb-3 flex flex-wrap gap-2">
          <input key={q} type="search" name="q" defaultValue={q} maxLength={100} aria-label="搜尋名稱或登入信箱" placeholder="搜尋名稱或登入信箱" className="field min-w-0 basis-full sm:max-w-sm sm:flex-1 sm:basis-auto" />
          <button type="submit" className="btn shrink-0">
            搜尋
          </button>
          {q ? (
            <button type="submit" name="clear" value="1" className="btn shrink-0">
              看全部
            </button>
          ) : null}
        </form>
        {workspaces.error ? (
          <p role="alert" className="notice notice-error">
            客戶清單沒有載入成功。請重新整理頁面；如果還是一樣，請確認資料庫連線是否正常。
          </p>
        ) : workspaces.data.length === 0 ? (
          <EmptyState title={q ? "沒有符合的客戶" : "還沒有客戶"}>{q ? "換個名稱或信箱再找一次。" : "有人註冊並取好名稱後會出現在這裡。"}</EmptyState>
        ) : (
          <>
            <p className="muted mb-2 text-[0.88rem]">共 {number(total)} 個，新的在前。用量從每月 1 日台北時間 00:00 起算，不含模擬帳號；AI 費用則包含模擬測試。</p>
            <ul className="panel divide-line-soft divide-y" aria-label="客戶">
              {workspaces.data.map((w) => (
                <Workspace key={w.id} w={w} />
              ))}
            </ul>
            <Pager page={page} pageCount={Math.ceil(total / PER_PAGE)} href={href} />
          </>
        )}
      </section>

      <section>
        <h2 className="section-title mb-1">本月 AI 用量</h2>
        <p className="muted mb-3 text-[0.9rem]">所有客戶加總。費用依官方定價估算，實際金額以 Claude Console 帳單為準。最上面的合計含還在進行的呼叫，和各客戶加總可能差一點。</p>
        {aiSummary.error ? (
          <p role="alert" className="notice notice-error">
            AI 用量沒有載入成功。請重新整理頁面再試一次。
          </p>
        ) : aiRows.length === 0 ? (
          <p className="panel muted px-5 py-8 text-center">這個月還沒有用到 AI。</p>
        ) : (
          <div className="panel relative overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>模型</th>
                  <th>帳號</th>
                  <th>呼叫次數</th>
                  <th>輸入</th>
                  <th>快取寫入</th>
                  <th>快取讀取</th>
                  <th>輸出</th>
                  <th>估算費用</th>
                  <th>每次平均</th>
                </tr>
              </thead>
              <tbody>
                {aiRows.map((row) => (
                  <tr key={`${row.model}:${row.simulated}`}>
                    <td className="whitespace-nowrap">{row.model}</td>
                    <td className="whitespace-nowrap">{row.simulated ? "模擬" : "真實"}</td>
                    <td>{number(row.calls)}</td>
                    <td>{number(row.input_tokens)}</td>
                    <td>{number(row.cache_write_tokens)}</td>
                    <td>{number(row.cache_read_tokens)}</td>
                    <td>{number(row.output_tokens)}</td>
                    <td className="whitespace-nowrap">{row.cost === null ? "沒有價格資料" : usd(row.cost)}</td>
                    <td className="whitespace-nowrap">{row.cost === null || row.calls === 0 ? "—" : usd(row.cost / row.calls)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

export default function AdminPage({ searchParams }: PageProps<"/admin">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}
