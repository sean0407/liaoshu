import { MAX_SIMULATED_CHANNELS, PLAN_ORDER, PLANS, type Plan } from "@/lib/plans";

// 方案比較：數字全部從 src/lib/plans.ts 讀，這裡不寫死。
// 桌機用表格；手機寬度放不下六欄，改成一個方案一段的清單。

const number = (n: number) => n.toLocaleString("zh-TW");

function price(plan: Plan): string {
  return plan.priceMonthly === 0 ? "免費" : `NT$${number(plan.priceMonthly)}／月`;
}

function limit(value: number | null, unit: string): string {
  return value === null ? "不限" : `${number(value)} ${unit}`;
}

const COLUMNS: { label: string; value: (plan: Plan) => string }[] = [
  { label: "社群帳號", value: (p) => limit(p.channels, "個") },
  { label: "上線中的活動", value: (p) => limit(p.livePages, "個") },
  { label: "每月活動登記", value: (p) => limit(p.monthlyEntries, "筆") },
  { label: "粉絲名單", value: (p) => limit(p.fans, "位") },
  { label: "啟用中的留言回覆", value: (p) => limit(p.activeCampaigns, "個") },
  { label: "每月留言私訊", value: (p) => limit(p.monthlyTriggers, "則") },
  { label: "每月 AI 回覆", value: (p) => (p.monthlyAiReplies === 0 ? "不含" : `${number(p.monthlyAiReplies)} 則`) },
];

export function PlanTable() {
  const plans = PLAN_ORDER.map((id) => PLANS[id]);

  return (
    <>
      <div className="panel hidden overflow-x-auto md:block">
        <table className="table">
          <caption className="sr-only">各方案的月費與額度</caption>
          <thead>
            <tr>
              <th scope="col">方案</th>
              <th scope="col">月費</th>
              {COLUMNS.map((column) => (
                <th key={column.label} scope="col">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {plans.map((plan) => (
              <tr key={plan.id} className="[&:last-child>th]:border-b-0">
                {/* 列標題沿用 td 的樣式（.table th 是給欄標題用的小字） */}
                <th scope="row" className="border-line-soft text-ink px-[0.9rem] py-3 text-[0.92rem] font-bold">
                  {plan.name}
                </th>
                <td className="whitespace-nowrap">{price(plan)}</td>
                {COLUMNS.map((column) => (
                  <td key={column.label} className="whitespace-nowrap">
                    {column.value(plan)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="panel divide-line-soft divide-y md:hidden">
        {plans.map((plan) => (
          <li key={plan.id} className="px-4 py-4">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="section-title">{plan.name}</h3>
              <p className="font-medium">{price(plan)}</p>
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-[0.9rem]">
              {COLUMNS.map((column) => (
                <div key={column.label}>
                  <dt className="muted text-[0.82rem]">{column.label}</dt>
                  <dd>{column.value(plan)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>

      <p className="muted mt-3 max-w-[40em] text-[0.86rem]">
        「社群帳號」指連結的真實帳號。模擬帳號不計入，每個工作區可以另外建立 {MAX_SIMULATED_CHANNELS} 個。
      </p>
    </>
  );
}
