import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { deleteDmRuleAction, setDmRuleStatusAction } from "@/app/actions/dm";
import { deleteAnswerAction } from "@/app/actions/channels";
import { AiSwitch } from "@/components/ai-switch";
import { t } from "@/i18n/app";
import { AiSettingsForm, DmRuleForm } from "@/components/dm-forms";
import { ActionButton } from "@/components/form-bits";
import { ChannelName, EmptyState, PageHeader, PageSkeleton } from "@/components/page";
import { aiConfigured } from "@/lib/ai/claude";
import { requireContext } from "@/lib/auth";
import { SIMULATED_AI_MONTHLY } from "@/lib/plans";
import { getMonthlyUsage } from "@/lib/usage";

export const metadata: Metadata = { title: "私訊規則與 AI" };

const MATCH_MODE_LABEL: Record<string, string> = { contains_any: "包含任一關鍵字", exact: "完全相符" };

/** 顧客傳私訊進來時的處理順序（與 src/lib/engine/process.ts 的 handleMessage 一致） */
function HandlingOrder() {
  return (
    <section className="mb-8 max-w-2xl text-[0.93rem]" aria-labelledby="dm-order-title">
      <p id="dm-order-title">顧客傳私訊進來時，會照下面的順序處理。前面的步驟處理了，就不會再往下。</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        <li>顧客點了按鈕或快速回覆：接續那個流程的下一步。</li>
        <li>顧客正在某個流程中（例如剛被問 Email）：把這則私訊交給流程。</li>
        <li>私訊符合關鍵字規則：執行規則指定的流程。</li>
        <li>都不符合，而且這個帳號有用 AI：AI 擬草稿，或在有把握時自動回。</li>
      </ol>
      <p className="muted mt-2">顧客已標記「待真人回覆」時，AI 不會插話，等你到收件匣回覆。</p>
    </section>
  );
}

function AiUsage({ used, limit, planName }: { used: number; limit: number; planName: string }) {
  const ratio = limit > 0 ? Math.min(1, used / limit) : 0;
  const full = limit > 0 && used >= limit;
  return (
    <div className="mb-4 max-w-md">
      <div className="flex items-baseline justify-between gap-3 text-[0.9rem]">
        <span>本月 AI 回覆（{planName}）</span>
        <span className={full ? "font-medium text-alert" : "muted"}>
          {used.toLocaleString("zh-TW")}／{limit.toLocaleString("zh-TW")} 則
        </span>
      </div>
      {limit > 0 ? (
        <div className="bg-line-soft mt-1.5 h-1.5 overflow-hidden rounded-full" role="presentation">
          <div className={`h-full rounded-full ${full ? "bg-alert" : "bg-jade"}`} style={{ width: `${Math.max(2, ratio * 100)}%` }} />
        </div>
      ) : null}
      <p className="hint">
        每個月 1 日重新計算，只計真實帳號。模擬帳號另有每月 {SIMULATED_AI_MONTHLY} 則的試用，不佔方案額度。
      </p>
    </div>
  );
}

const SHOWN_ANSWERS = 5;

function LearnedAnswers({ answers }: { answers: { id: string; question: string; answer: string }[] }) {
  if (answers.length === 0) return null;
  const list = (items: typeof answers) => (
    <ul className="divide-line-soft divide-y">
      {items.map((item) => (
        <li key={item.id} className="flex items-start justify-between gap-4 py-3">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className="muted text-[0.86rem]">{item.question}</p>
            <p className="whitespace-pre-line">{item.answer}</p>
          </div>
          <ActionButton action={deleteAnswerAction.bind(null, item.id)} confirm={t.ai.learnedConfirm}>
            {t.ai.learnedDelete}
          </ActionButton>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="mt-6">
      <h4 className="font-medium">{t.ai.learnedTitle}</h4>
      <p className="hint">{t.ai.learnedHint}</p>
      {list(answers.slice(0, SHOWN_ANSWERS))}
      {answers.length > SHOWN_ANSWERS ? (
        <details>
          <summary className="cursor-pointer text-[0.9rem] text-jade-deep">{t.ai.learnedMore(answers.length - SHOWN_ANSWERS)}</summary>
          {list(answers.slice(SHOWN_ANSWERS))}
        </details>
      ) : null}
    </div>
  );
}

async function Content() {
  const ctx = await requireContext();
  const db = ctx.db;

  const [channelsResult, flowsResult, rulesResult, usage, answersResult, pausedResult] = await Promise.all([
    db
      .from("channels")
      .select("id, name, username, platform, mode, ai_enabled, ai_auto, ai_persona, ai_knowledge, ai_handoff_keywords")
      // Threads 沒有私訊
      .neq("platform", "threads")
      .order("created_at", { ascending: true }),
    db.from("flows").select("id, name").order("created_at", { ascending: true }),
    db
      .from("dm_rules")
      .select("id, name, status, match_mode, keywords, channels (name, platform, mode), flows (id, name)")
      .order("created_at", { ascending: true }),
    getMonthlyUsage(db, ctx.workspace.id),
    db.from("ai_answers").select("id, channel_id, question, answer").order("created_at", { ascending: false }),
    db.from("workspaces").select("ai_paused").eq("id", ctx.workspace.id).single(),
  ]);
  const channels = channelsResult.data ?? [];
  const flows = flowsResult.data ?? [];
  const rules = rulesResult.data ?? [];
  const answers = answersResult.data ?? [];
  const paused = pausedResult.data?.ai_paused ?? false;
  const aiUsed = usage.aiLive;
  const aiLimit = ctx.plan.monthlyAiReplies;
  const header = <PageHeader title="私訊規則與 AI" description="設定顧客傳私訊進來時，哪些訊息要執行流程，哪些交給 AI 回覆。" />;

  // 任何一項沒載到就不顯示表單，避免把「讀取失敗」誤當成「還沒有資料」。
  if (channelsResult.error || flowsResult.error || rulesResult.error || answersResult.error || pausedResult.error) {
    return (
      <>
        {header}
        <p role="alert" className="notice notice-error">
          私訊規則與 AI 設定沒有載入成功。請重新整理頁面；如果還是一樣，稍後再試。
        </p>
      </>
    );
  }

  return (
    <>
      {header}
      <HandlingOrder />

      {channels.length === 0 ? (
        <EmptyState
          title="先加入一個社群帳號"
          action={
            <Link href="/app/channels" className="btn btn-primary">
              前往社群帳號
            </Link>
          }
        >
          私訊規則與 AI 回覆都是跟著社群帳號設定的。還沒開通真實帳號時，可以先建立模擬帳號來試。
        </EmptyState>
      ) : (
        <>
          <section className="mb-10" aria-labelledby="dm-rules-title">
            <h2 id="dm-rules-title" className="section-title">
              私訊關鍵字規則
            </h2>
            <p className="muted mt-1 mb-4 max-w-2xl text-[0.9rem]">
              顧客的私訊符合關鍵字時，自動執行你指定的流程。同一個帳號有好幾條規則都符合時，執行排在前面（較早建立）的那一條。
            </p>

            {flows.length === 0 ? (
              <EmptyState
                title="先建立一個私訊流程"
                action={
                  <Link href="/app/flows" className="btn btn-primary">
                    前往私訊流程
                  </Link>
                }
              >
                規則的作用是「看到關鍵字就執行某個流程」，所以要先有流程才能新增規則。
              </EmptyState>
            ) : (
              <>
                <div className="panel relative mb-5 overflow-x-auto">
                  {rules.length === 0 ? (
                    <p className="muted px-5 py-8 text-center text-[0.93rem]">還沒有私訊規則。用下方的表單新增第一條。</p>
                  ) : (
                    <table className="table">
                      <thead>
                        <tr>
                          <th>規則</th>
                          <th>社群帳號</th>
                          <th>關鍵字</th>
                          <th>執行的流程</th>
                          <th>狀態</th>
                          <th>
                            <span className="sr-only">操作</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {rules.map((rule) => {
                          const active = rule.status === "active";
                          return (
                            <tr key={rule.id}>
                              <td className="min-w-24 font-medium">{rule.name}</td>
                              <td className="min-w-36">{rule.channels ? <ChannelName channel={rule.channels} /> : <span className="faint">—</span>}</td>
                              <td className="min-w-40">
                                <span className="muted mb-1 block text-[0.82rem]">{MATCH_MODE_LABEL[rule.match_mode] ?? rule.match_mode}</span>
                                <span className="flex flex-wrap gap-1.5">
                                  {rule.keywords.map((keyword) => (
                                    <span key={keyword} className="keyword">
                                      {keyword}
                                    </span>
                                  ))}
                                </span>
                              </td>
                              <td className="min-w-24">
                                {rule.flows ? (
                                  <Link href={`/app/flows/${rule.flows.id}`} className="underline-offset-2 hover:underline">
                                    {rule.flows.name}
                                  </Link>
                                ) : (
                                  <span className="faint">—</span>
                                )}
                              </td>
                              <td>{active ? <span className="status status-on">啟用中</span> : <span className="status">已暫停</span>}</td>
                              <td>
                                <div className="flex items-start justify-end gap-2">
                                  <ActionButton action={setDmRuleStatusAction.bind(null, rule.id, active ? "paused" : "active")}>
                                    {active ? "暫停" : "啟用"}
                                  </ActionButton>
                                  <ActionButton
                                    action={deleteDmRuleAction.bind(null, rule.id)}
                                    confirm={`確定要刪除規則「${rule.name}」嗎？刪除後，符合這些關鍵字的私訊不會再執行流程，無法復原。`}
                                    className="btn btn-sm btn-danger"
                                  >
                                    刪除
                                  </ActionButton>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="panel p-5">
                  <h3 className="section-title mb-4">新增規則</h3>
                  <DmRuleForm
                    channels={channels.map((c) => ({ id: c.id, name: c.name, platform: c.platform, mode: c.mode }))}
                    flows={flows}
                  />
                </div>
              </>
            )}
          </section>

          <section aria-labelledby="dm-ai-title">
            <h2 id="dm-ai-title" className="section-title">
              AI 回覆
            </h2>
            <p className="muted mt-1 mb-4 max-w-2xl text-[0.9rem]">
              AI 只根據你填的商家資料回答，資料裡沒寫的事不會自己編。答不了的先擬成草稿，放在收件匣等你確認。粉絲說要找真人時，AI 會停止回覆並通知你。
            </p>

            <AiUsage used={aiUsed} limit={aiLimit} planName={ctx.plan.name} />

            {aiUsed >= aiLimit ? (
              <p className="notice notice-warn mb-4">
                這個月的 AI 回覆額度用完了。真實帳號的 AI 會先停止回覆，下個月 1 日恢復；想現在繼續用，請升級方案。
                <Link href="/app/settings" className="ml-1 font-medium underline underline-offset-2">
                  查看方案
                </Link>
              </p>
            ) : null}

            {!aiConfigured() ? (
              <p className="notice notice-warn mb-4">
                平台尚未開通 AI 回覆服務。現在開啟的話，模擬帳號會收到一則示範回覆，真實帳號暫時不會有 AI 回覆。設定可以先填好，開通後直接沿用。
              </p>
            ) : null}

            {channels.some((channel) => channel.ai_enabled) ? <AiSwitch paused={paused} /> : null}

            <div className="panel">
              {channels.map((channel, index) => (
                <div key={channel.id} className={`p-5 ${index > 0 ? "border-line-soft border-t" : ""}`}>
                  <h3 className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <ChannelName channel={channel} />
                    {channel.ai_enabled ? <span className="status status-on">{t.ai.modes[channel.ai_auto ? "auto" : "draft"][0]}</span> : <span className="status">{t.ai.modes.off[0]}</span>}
                  </h3>
                  <AiSettingsForm
                    channel={{
                      id: channel.id,
                      name: channel.name,
                      ai_enabled: channel.ai_enabled,
                      ai_auto: channel.ai_auto,
                      ai_persona: channel.ai_persona,
                      ai_knowledge: channel.ai_knowledge,
                      ai_handoff_keywords: channel.ai_handoff_keywords,
                    }}
                  />
                  <LearnedAnswers answers={answers.filter((a) => a.channel_id === channel.id)} />
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </>
  );
}

export default function DmPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}
