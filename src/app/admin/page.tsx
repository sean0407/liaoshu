import { Suspense } from "react";
import { WorkspacePlanForm } from "@/components/admin-plan-form";
import { ModerationButtons } from "@/components/moderation";
import { PageHeader, PageSkeleton } from "@/components/page";
import { ReleaseEmail } from "@/components/release-email";
import { t } from "@/i18n/app";
import { estimateCostUsd } from "@/lib/ai/pricing";
import { requirePlatformAdmin } from "@/lib/auth";
import { getPlan, monthStartIso, PLAN_ORDER, PLANS } from "@/lib/plans";

/** 最多列出幾個工作區（新的在前） */
const MAX_WORKSPACES = 200;
/** 每次向資料庫要幾列；資料庫設定的上限比較小時，會自動照實際拿到的列數往下翻頁 */
const PAGE_SIZE = 1000;
/** 每一種計數最多讀幾列，超過就停，並在畫面上說明數字可能偏低 */
const MAX_ROWS = 20000;
/** 工作區超過 MAX_WORKSPACES 時，用 workspace_id 分批篩選，避免網址過長 */
const ID_CHUNK = 100;

const PLAN_OPTIONS = PLAN_ORDER.map((id) => ({ id, name: PLANS[id].name }));

const CREATED_AT = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei",
  year: "numeric",
  month: "numeric",
  day: "numeric",
});

type PageResult<T> = { data: T[] | null; count: number | null; error: unknown };

/**
 * 把一個查詢的所有列讀回來（最多 MAX_ROWS 列）：第一頁順便問總筆數，其餘各頁同時送出。
 * complete 為 false 代表有某一頁失敗，或資料超過 MAX_ROWS，彙總出來的數字可能偏低。
 */
async function fetchAllRows<T>(
  fetchPage: (from: number, to: number, withCount: boolean) => PromiseLike<PageResult<T>>,
): Promise<{ rows: T[]; complete: boolean }> {
  const first = await fetchPage(0, PAGE_SIZE - 1, true);
  if (first.error || !first.data) return { rows: [], complete: false };
  const rows = [...first.data];
  const total = first.count ?? rows.length;
  const size = rows.length;
  if (size === 0 || size >= total) return { rows, complete: true };

  const offsets: number[] = [];
  for (let from = size; from < Math.min(total, MAX_ROWS); from += size) offsets.push(from);
  const rest = await Promise.all(offsets.map((from) => fetchPage(from, from + size - 1, false)));
  let complete = total <= MAX_ROWS;
  for (const page of rest) {
    if (page.error || !page.data) complete = false;
    else rows.push(...page.data);
  }
  return { rows, complete };
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function Content() {
  // db 不受 RLS 限制，只有確認是平台管理員之後才拿得到。
  const { db } = await requirePlatformAdmin();
  const since = monthStartIso();

  const workspacesResult = await db
    .from("workspaces")
    .select("id, name, plan, created_at, suspended_at", { count: "exact" })
    .order("created_at", { ascending: false })
    .order("id", { ascending: true })
    .limit(MAX_WORKSPACES);

  const header = <PageHeader title="工作區" description="所有工作區的方案與用量。目前沒有線上付款，客戶要升級或變更方案時，在這裡手動調整。" />;

  if (workspacesResult.error || !workspacesResult.data) {
    return (
      <>
        {header}
        <p role="alert" className="notice notice-error">
          工作區清單沒有載入成功。請重新整理頁面；如果還是一樣，請確認資料庫連線是否正常。
        </p>
      </>
    );
  }

  const workspaces = workspacesResult.data;
  const total = workspacesResult.count ?? workspaces.length;
  const ids = workspaces.map((w) => w.id);

  // 全部工作區都列出來時不需要篩選，一種計數一個查詢；超過上限時才用 workspace_id 分批篩選。
  const scopes: (string[] | null)[] = ids.length === 0 ? [] : total <= workspaces.length ? [null] : chunk(ids, ID_CHUNK);

  const [channelPages, campaignPages, hitPages] = await Promise.all([
    Promise.all(
      scopes.map((scope) =>
        fetchAllRows((from, to, withCount) => {
          let query = db.from("channels").select("workspace_id, mode", withCount ? { count: "exact" } : undefined);
          if (scope) query = query.in("workspace_id", scope);
          return query.order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to);
        }),
      ),
    ),
    Promise.all(
      scopes.map((scope) =>
        fetchAllRows((from, to, withCount) => {
          let query = db
            .from("campaigns")
            .select("workspace_id", withCount ? { count: "exact" } : undefined)
            .eq("status", "active");
          if (scope) query = query.in("workspace_id", scope);
          return query.order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to);
        }),
      ),
    ),
    Promise.all(
      scopes.map((scope) =>
        fetchAllRows((from, to, withCount) => {
          let query = db
            .from("campaign_hits")
            .select("workspace_id", withCount ? { count: "exact" } : undefined)
            .gte("created_at", since);
          if (scope) query = query.in("workspace_id", scope);
          return query.order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to);
        }),
      ),
    ),
  ]);

  const stats = new Map(ids.map((id) => [id, { live: 0, simulated: 0, activeCampaigns: 0, triggers: 0 }]));
  for (const page of channelPages) {
    for (const row of page.rows) {
      const entry = stats.get(row.workspace_id);
      if (!entry) continue;
      if (row.mode === "simulated") entry.simulated += 1;
      else entry.live += 1;
    }
  }
  for (const page of campaignPages) {
    for (const row of page.rows) {
      const entry = stats.get(row.workspace_id);
      if (entry) entry.activeCampaigns += 1;
    }
  }
  for (const page of hitPages) {
    for (const row of page.rows) {
      const entry = stats.get(row.workspace_id);
      if (entry) entry.triggers += 1;
    }
  }

  const incomplete = [
    channelPages.every((p) => p.complete) ? null : "社群帳號數",
    campaignPages.every((p) => p.complete) ? null : "啟用中的活動數",
    hitPages.every((p) => p.complete) ? null : "本月留言觸發數",
  ].filter((label) => label !== null);

  const number = (value: number) => value.toLocaleString("zh-TW");

  const [aiSummary, pauses, reports, blocked] = await Promise.all([
    db.rpc("ai_usage_summary", { p_since: since }),
    db.from("email_pauses").select("workspace_id, reason, paused_at, workspaces (name)").is("released_at", null).order("paused_at"),
    db
      .from("page_reports")
      .select("id, reason, detail, created_at, page:activity_pages (id, slug, title, blocked_at, workspace:workspaces (id, name))")
      .is("resolved_at", null)
      .order("created_at")
      .limit(200),
    db.from("activity_pages").select("id, title, blocked_at, workspace:workspaces (name)").not("blocked_at", "is", null).order("blocked_at", { ascending: false }).limit(200),
  ]);
  const aiRows = (aiSummary.data ?? []).map((row) => {
    const totals = {
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      cacheWriteTokens: row.cache_write_tokens,
      cacheReadTokens: row.cache_read_tokens,
    };
    return { ...row, cost: estimateCostUsd(row.model, totals) };
  });
  const aiTotalCost = aiRows.reduce((sum, row) => sum + (row.cost ?? 0), 0);
  const aiUnpriced = aiRows.some((row) => row.cost === null);
  // 同一個活動的檢舉放在一起，處理一次就全部結案
  const reported = new Map<string, NonNullable<typeof reports.data>>();
  for (const report of reports.data ?? []) reported.set(report.page.id, [...(reported.get(report.page.id) ?? []), report]);
  const usd = (value: number) => `US$${value.toFixed(value < 1 ? 4 : 2)}`;

  return (
    <>
      {header}

      {total > workspaces.length ? (
        <p className="notice notice-warn mb-5">
          共有 {number(total)} 個工作區，這裡只列出最新建立的 {number(workspaces.length)} 個。
        </p>
      ) : null}
      {incomplete.length > 0 ? (
        <p role="alert" className="notice notice-warn mb-5">
          {incomplete.join("、")}可能比實際少：有資料沒有載入成功，或筆數超過 {number(MAX_ROWS)} 筆的統計上限。重新整理頁面可以再試一次。
        </p>
      ) : null}

      <section className="mb-8">
        <h2 className="section-title mb-2">{t.reports.title}</h2>
        {reports.error ? (
          <p role="alert" className="notice notice-error">
            檢舉沒有載入成功。請重新整理頁面再試一次。
          </p>
        ) : reported.size === 0 ? (
          <p className="muted text-[0.93rem]">{t.reports.none}</p>
        ) : (
          <ul className="panel divide-line-soft divide-y">
            {[...reported.values()].map((rows) => {
              const { page } = rows[0];
              return (
                <li key={page.id} className="space-y-3 px-4 py-4 sm:px-5">
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <a href={`/p/${page.slug}`} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
                      {page.title}
                    </a>
                    <p className="muted text-[0.88rem]">{page.workspace.name}</p>
                    <ul className="mt-2 space-y-1 text-[0.93rem]">
                      {rows.map((row) => (
                        <li key={row.id}>
                          {CREATED_AT.format(new Date(row.created_at))} {t.reports.reasons[row.reason]}
                          {row.detail ? `：${row.detail}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <ModerationButtons
                    name={page.title}
                    actions={[
                      { kind: "dismiss", id: page.id },
                      { kind: "block", id: page.id },
                      { kind: "suspend", id: page.workspace.id },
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
            {blocked.data.map((page) => (
              <li key={page.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p className="font-medium">{page.title}</p>
                  <p className="muted text-[0.88rem]">
                    {page.workspace.name}，{CREATED_AT.format(new Date(page.blocked_at!))}停用
                  </p>
                </div>
                <ModerationButtons name={page.title} actions={[{ kind: "unblock", id: page.id }]} />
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
                    {pause.reason === "complained" ? "垃圾信檢舉太多" : "退信太多"}，{CREATED_AT.format(new Date(pause.paused_at))}開始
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
      <section className="panel relative overflow-x-auto">
        {workspaces.length === 0 ? (
          <p className="muted px-5 py-8 text-center">還沒有任何工作區。</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>工作區</th>
                <th>方案</th>
                <th>建立時間</th>
                <th>社群帳號（真實／模擬）</th>
                <th>啟用中的活動</th>
                <th>本月留言觸發</th>
                <th>變更方案</th>
                <th>帳號</th>
              </tr>
            </thead>
            <tbody>
              {workspaces.map((workspace) => {
                const entry = stats.get(workspace.id);
                return (
                  <tr key={workspace.id}>
                    <td className="min-w-40 font-medium break-words">{workspace.name}</td>
                    <td className="whitespace-nowrap">{getPlan(workspace.plan).name}</td>
                    <td className="muted whitespace-nowrap">{CREATED_AT.format(new Date(workspace.created_at))}</td>
                    <td className="whitespace-nowrap">
                      {number(entry?.live ?? 0)}／{number(entry?.simulated ?? 0)}
                    </td>
                    <td>{number(entry?.activeCampaigns ?? 0)}</td>
                    <td>{number(entry?.triggers ?? 0)}</td>
                    <td>
                      <WorkspacePlanForm
                        workspaceId={workspace.id}
                        workspaceName={workspace.name}
                        currentPlan={workspace.plan}
                        plans={PLAN_OPTIONS}
                      />
                    </td>
                    <td className="whitespace-nowrap">
                      {workspace.suspended_at ? <p className="mb-1 text-[0.88rem] text-alert">{t.reports.suspended}</p> : null}
                      <ModerationButtons name={workspace.name} actions={[{ kind: workspace.suspended_at ? "restore" : "suspend", id: workspace.id }]} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {total <= workspaces.length && workspaces.length > 0 ? (
        <p className="faint mt-4 text-[0.84rem]">共 {number(total)} 個工作區，新建立的排在前面。本月從台北時間每月 1 日 00:00 起算。</p>
      ) : null}

      <section className="mt-8">
        <h2 className="mb-1 text-lg font-semibold">本月 AI 用量</h2>
        <p className="muted mb-3 text-[0.9rem]">全平台所有工作區的加總，每呼叫一次模型記一筆。成本依程式內建的定價估算，實際金額以 Claude Console 帳單為準。</p>
        {aiSummary.error ? (
          <p role="alert" className="notice notice-error">
            AI 用量沒有載入成功。請重新整理頁面再試一次。
          </p>
        ) : aiRows.length === 0 ? (
          <p className="panel muted px-5 py-8 text-center">本月還沒有 AI 呼叫紀錄。</p>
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
                  <th>估算成本</th>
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
                    <td className="whitespace-nowrap">{row.cost === null ? "無價格資料" : usd(row.cost)}</td>
                    <td className="whitespace-nowrap">{row.cost === null || row.calls === 0 ? "—" : usd(row.cost / row.calls)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="faint px-5 py-3 text-[0.84rem]">
              本月估算合計 {usd(aiTotalCost)}
              {aiUnpriced ? "（不含沒有價格資料的模型）" : ""}。輸入不含快取讀寫的部分。
            </p>
          </div>
        )}
      </section>
    </>
  );
}

export default function AdminPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}
