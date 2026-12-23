import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { deleteDmRuleAction, setDmRuleStatusAction } from "@/app/actions/dm";
import { deleteAnswerAction } from "@/app/actions/channels";
import { AiSwitch } from "@/components/ai-switch";
import { t } from "@/i18n/app";
import { AiSettingsForm, DmRuleForm } from "@/components/dm-forms";
import { TryOutButton } from "@/components/channel-forms";
import { ActionButton } from "@/components/form-bits";
import { Keywords, List, ListItem } from "@/components/list";
import { ChannelName, EmptyState, PageHeader, PageSkeleton } from "@/components/page";
import { aiConfigured } from "@/lib/ai/claude";
import { requireContext } from "@/lib/auth";
import { SIMULATED_AI_MONTHLY } from "@/lib/plans";
import { getMonthlyUsage } from "@/lib/usage";

export const metadata: Metadata = { title: t.nav.dm };

const MATCH_MODE_LABEL: Record<string, string> = { contains_any: "包含任一關鍵字", exact: "完全相符" };

/** 粉絲傳私訊進來時的處理順序（與 src/lib/engine/process.ts 的 handleMessage 一致） */
function HandlingOrder() {
  return (
    <details className="disclosure mt-4 max-w-2xl">
      <summary>好幾條規則都符合時，會用哪一條？</summary>
      <ol className="list-decimal space-y-1 pl-5">
        <li>粉絲點了按鈕或快速回覆：接續那個流程的下一步。</li>
        <li>粉絲正在某個流程中（例如剛被問 Email）：把這則私訊交給流程。</li>
        <li>符合關鍵字規則：執行規則指定的流程。好幾條都符合時，用最早建立的那一條。</li>
        <li>都不符合，而且這個帳號有用 AI：AI 擬草稿，或在有把握時自動回。</li>
      </ol>
      <p className="mt-2">粉絲在等真人回覆時，AI 不會插話，等你到收件匣回覆。</p>
    </details>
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
  const header = <PageHeader title={t.nav.dm} />;

  // 任何一項沒載到就不顯示表單，避免把「讀取失敗」誤當成「還沒有資料」。
  if (channelsResult.error || flowsResult.error || rulesResult.error || answersResult.error || pausedResult.error) {
    return (
      <>
        {header}
        <p role="alert" className="notice notice-error">
          私訊與 AI 的設定沒有載入成功。請重新整理頁面；如果還是一樣，稍後再試。
        </p>
      </>
    );
  }

  return (
    <>
      {header}

      {channels.length === 0 ? (
        <EmptyState
          title={t.tryOut.title}
          action={<TryOutButton next="/app/dm" />}
        >
          {t.tryOut.dm}
        </EmptyState>
      ) : (
        <>
          <section className="mb-10" aria-labelledby="dm-rules-title">
            <h2 id="dm-rules-title" className="section-title">
              關鍵字規則
            </h2>
            <p className="muted mt-1 mb-4 max-w-2xl text-[0.9rem]">粉絲私訊裡有這些字，就自動執行你指定的流程。</p>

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
                {rules.length > 0 ? (
                  <div className="mb-5">
                    <List label="關鍵字規則">
                      {rules.map((rule) => {
                        const active = rule.status === "active";
                        return (
                          <ListItem
                            key={rule.id}
                            title={rule.name}
                            status={active ? <span className="status status-on">啟用中</span> : <span className="status status-warn">已暫停</span>}
                            actions={
                              <>
                                <ActionButton action={setDmRuleStatusAction.bind(null, rule.id, active ? "paused" : "active")}>{active ? "暫停" : "啟用"}</ActionButton>
                                <ActionButton
                                  action={deleteDmRuleAction.bind(null, rule.id)}
                                  confirm={`確定要刪除規則「${rule.name}」嗎？刪除後，符合這些關鍵字的私訊不會再執行流程，無法復原。`}
                                  className="btn btn-sm btn-danger"
                                >
                                  刪除
                                </ActionButton>
                              </>
                            }
                          >
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                              <Keywords words={rule.keywords} max={12} />
                              <span className="muted">{MATCH_MODE_LABEL[rule.match_mode] ?? rule.match_mode}</span>
                            </div>
                            <p className="flex flex-wrap gap-x-4">
                              {rule.flows ? (
                                <Link href={`/app/flows/${rule.flows.id}`} className="text-jade-deep underline underline-offset-2">
                                  執行「{rule.flows.name}」
                                </Link>
                              ) : (
                                <span className="text-alert">流程已經刪除</span>
                              )}
                              {rule.channels ? <ChannelName channel={rule.channels} /> : null}
                            </p>
                          </ListItem>
                        );
                      })}
                    </List>
                  </div>
                ) : null}

                <div className="panel p-5">
                  <h3 className="section-title mb-4">新增規則</h3>
                  <DmRuleForm
                    channels={channels.map((c) => ({ id: c.id, name: c.name, platform: c.platform, mode: c.mode }))}
                    flows={flows}
                  />
                </div>
                <HandlingOrder />
              </>
            )}
          </section>

          <section aria-labelledby="dm-ai-title">
            <h2 id="dm-ai-title" className="section-title">
              AI 回覆
            </h2>
            <p className="muted mt-1 mb-4 max-w-2xl text-[0.9rem]">
              AI 只根據你填的商家資料回答，答不了的會放在收件匣等你。粉絲說要找真人時，AI 會停下來並通知你。
            </p>

            <AiUsage used={aiUsed} limit={aiLimit} planName={ctx.plan.name} />

            {aiUsed >= aiLimit ? (
              <p className="notice notice-warn mb-4">
                這個月的 AI 回覆額度用完了。真實帳號的 AI 會先停止回覆，下個月 1 日恢復；想現在繼續用，請升級方案。
                <Link href="/app/settings/plan" className="ml-1 font-medium underline underline-offset-2">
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
