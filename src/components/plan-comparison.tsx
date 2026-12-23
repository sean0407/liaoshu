import { MAX_SIMULATED_CHANNELS, PLAN_ORDER, PLANS, type Plan, type PlanId } from "@/lib/plans";

// 方案比較：後台與對外頁面共用，數字全部從 src/lib/plans.ts 讀。電腦用表格；手機一個方案一段，不用左右捲動。

const number = (value: number) => value.toLocaleString("zh-TW");
const orUnlimited = (value: number | null, unit: string) => (value === null ? "不限" : `${number(value)} ${unit}`);
const price = (plan: Plan) => (plan.priceMonthly === 0 ? "免費" : `NT$ ${number(plan.priceMonthly)}／月`);

const ROWS: { label: string; value: (plan: Plan) => string }[] = [
  { label: "可連結的真實帳號", value: (plan) => orUnlimited(plan.channels, "個") },
  { label: "同時上線的活動", value: (plan) => orUnlimited(plan.livePages, "個") },
  { label: "每月活動登記", value: (plan) => orUnlimited(plan.monthlyEntries, "筆") },
  { label: "粉絲名單", value: (plan) => orUnlimited(plan.fans, "位") },
  { label: "啟用中的留言回覆", value: (plan) => orUnlimited(plan.activeCampaigns, "組") },
  { label: "每月留言私訊", value: (plan) => orUnlimited(plan.monthlyTriggers, "則") },
  { label: "每月電子報", value: (plan) => `${number(plan.monthlyEmails)} 封` },
  { label: "每月 AI 回覆", value: (plan) => (plan.monthlyAiReplies === 0 ? "不含" : `${number(plan.monthlyAiReplies)} 則`) },
];

export function PlanComparison({ current }: { current?: PlanId }) {
  const plans = PLAN_ORDER.map((id) => PLANS[id]);
  const mine = <span className="ml-2 font-medium text-jade-deep">目前方案</span>;
  return (
    <>
      <div className="panel hidden overflow-hidden lg:block">
        <table className="table">
          <caption className="sr-only">各方案的月費與額度</caption>
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">項目</span>
              </th>
              {plans.map((plan) => (
                <th key={plan.id} scope="col" className={plan.id === current ? "bg-jade-tint" : undefined}>
                  <span className="text-[0.95rem] font-bold text-ink">{plan.name}</span>
                  {plan.id === current ? mine : null}
                  <span className="block font-normal">{price(plan)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => (
              <tr key={row.label} className="[&:last-child>th]:border-b-0">
                <th scope="row" className="border-line-soft">
                  {row.label}
                </th>
                {plans.map((plan) => (
                  <td key={plan.id} className={`whitespace-nowrap ${plan.id === current ? "bg-jade-tint font-medium" : ""}`}>
                    {row.value(plan)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="grid gap-3 md:grid-cols-2 lg:hidden">
        {plans.map((plan) => (
          <li key={plan.id} className={`panel p-4 ${plan.id === current ? "outline-2 outline-jade" : ""}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <h3 className="section-title">
                {plan.name}
                {plan.id === current ? mine : null}
              </h3>
              <p className="font-medium">{price(plan)}</p>
            </div>
            <dl className="mt-3 space-y-1.5 text-[0.92rem]">
              {ROWS.map((row) => (
                <div key={row.label} className="flex justify-between gap-4">
                  <dt className="muted">{row.label}</dt>
                  <dd className="shrink-0">{row.value(plan)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      <p className="muted mt-3 max-w-[40em] text-[0.88rem]">模擬帳號不佔額度，每個工作區另外可以建立 {MAX_SIMULATED_CHANNELS} 個。</p>
    </>
  );
}
