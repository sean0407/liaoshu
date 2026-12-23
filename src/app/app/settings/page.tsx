import type { Metadata } from "next";
import { Suspense } from "react";
import { WorkspaceName } from "@/components/workspace-name";
import { PageHeader, PageSkeleton } from "@/components/page";
import { PushSettings } from "@/components/push-settings";
import { t } from "@/i18n/app";
import { requireContext } from "@/lib/auth";
import { PLAN_ORDER, PLANS, type Plan } from "@/lib/plans";
import { pushPublicKey } from "@/lib/push";

export const metadata: Metadata = { title: "方案與設定" };

const number = (value: number) => value.toLocaleString("zh-TW");
const orUnlimited = (value: number | null, unit: string) => (value === null ? "不限" : `${number(value)} ${unit}`);

const COMPARISON: { label: string; value: (plan: Plan) => string }[] = [
  { label: "月費", value: (plan) => (plan.priceMonthly === 0 ? "免費" : `NT$ ${number(plan.priceMonthly)}／月`) },
  { label: "可連結的真實帳號", value: (plan) => orUnlimited(plan.channels, "個") },
  { label: "同時上線的活動", value: (plan) => orUnlimited(plan.livePages, "個") },
  { label: "每月活動登記", value: (plan) => orUnlimited(plan.monthlyEntries, "筆") },
  { label: "粉絲名單", value: (plan) => orUnlimited(plan.fans, "位") },
  { label: "啟用中的留言回覆", value: (plan) => orUnlimited(plan.activeCampaigns, "個") },
  { label: "每月留言私訊", value: (plan) => orUnlimited(plan.monthlyTriggers, "則") },
  { label: "每月電子報", value: (plan) => `${number(plan.monthlyEmails)} 封` },
  { label: "每月 AI 回覆", value: (plan) => `${number(plan.monthlyAiReplies)} 則` },
];

async function Content() {
  const ctx = await requireContext();
  const pushKey = pushPublicKey();
  const plans = PLAN_ORDER.map((id) => PLANS[id]);

  return (
    <>
      <PageHeader title="方案與設定" description="名稱、通知與目前方案。" />

      <section className="panel mb-8 p-5" aria-labelledby="workspace-title">
        <h2 id="workspace-title" className="section-title mb-3">
          帳號
        </h2>
        <WorkspaceName name={ctx.workspace.name} />
        <dl className="mt-5 grid gap-x-6 gap-y-3 text-[0.93rem] sm:grid-cols-[8rem_1fr]">
          <dt className="muted">登入的 Email</dt>
          <dd className="break-all">{ctx.user.email || "—"}</dd>
          <dt className="muted">目前方案</dt>
          <dd>{ctx.plan.name}</dd>
        </dl>
      </section>

      {pushKey ? (
        <section id="notifications" className="panel mb-8 scroll-mt-4 p-5" aria-labelledby="push-title">
          <h2 id="push-title" className="section-title mb-1">
            {t.push.section}
          </h2>
          <p className="muted mb-4 max-w-2xl text-[0.93rem]">{t.push.intro}</p>
          <PushSettings publicKey={pushKey} />
        </section>
      ) : null}

      <section aria-labelledby="plans-title">
        <h2 id="plans-title" className="section-title mb-2">
          方案比較
        </h2>
        <div className="panel relative overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">項目</span>
                </th>
                {plans.map((plan) => {
                  const current = plan.id === ctx.plan.id;
                  return (
                    <th key={plan.id} scope="col" className={current ? "bg-jade-tint" : undefined}>
                      <span className={current ? "font-bold text-ink" : undefined}>{plan.name}</span>
                      {current ? <span className="ml-2 font-medium text-jade-deep">目前方案</span> : null}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {COMPARISON.map((row, index) => (
                <tr key={row.label}>
                  {/* 列標題用 th 方便報讀軟體對應；邊線與字級改成跟同一列的 td 一致。 */}
                  <th
                    scope="row"
                    className={`border-line-soft py-3 text-[0.92rem] ${index === COMPARISON.length - 1 ? "border-b-0" : ""}`}
                  >
                    {row.label}
                  </th>
                  {plans.map((plan) => (
                    <td key={plan.id} className={`whitespace-nowrap ${plan.id === ctx.plan.id ? "bg-jade-tint font-medium" : ""}`}>
                      {row.value(plan)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 max-w-2xl text-[0.93rem]">{t.limits.note}</p>
        <p className="muted mt-2 max-w-2xl text-[0.9rem]">
          模擬帳號不佔真實帳號的額度，任何方案都可以用來測試。
        </p>
        <p className="mt-2 max-w-2xl text-[0.93rem]">
          升級或變更方案請聯絡我們，確認後會由我們替你調整，目前不需要在線上付款。
        </p>
      </section>
    </>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}
