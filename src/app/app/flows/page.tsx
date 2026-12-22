import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createFlowAction } from "@/app/actions/flows";
import { SubmitButton } from "@/components/form-bits";
import { formatDateTime, PageHeader, PageSkeleton } from "@/components/page";
import { requireContext } from "@/lib/auth";
import { FLOW_TEMPLATES } from "@/lib/flow/templates";
import { parseFlowDefinition } from "@/lib/flow/types";

export const metadata: Metadata = { title: "私訊流程" };

async function FlowList({ searchParams }: { searchParams: PageProps<"/app/flows">["searchParams"] }) {
  const [ctx, params] = await Promise.all([requireContext(), searchParams]);
  const [{ data: flows }, { data: campaigns }, { data: rules }] = await Promise.all([
    ctx.supabase.from("flows").select("id, name, definition, updated_at").order("updated_at", { ascending: false }).limit(200),
    ctx.supabase.from("campaigns").select("flow_id").not("flow_id", "is", null).limit(1000),
    ctx.supabase.from("dm_rules").select("flow_id").limit(1000),
  ]);
  const list = flows ?? [];
  const usage = new Map<string, number>();
  for (const row of [...(campaigns ?? []), ...(rules ?? [])]) {
    if (row.flow_id) usage.set(row.flow_id, (usage.get(row.flow_id) ?? 0) + 1);
  }

  return (
    <>
      {params.error === "create" ? <p className="notice notice-error mb-5">無法建立流程，請再試一次。</p> : null}
      <section className="panel mb-9 overflow-x-auto">
        {list.length === 0 ? (
          <p className="muted px-5 py-8 text-center">還沒有私訊流程。從下面挑一個範本開始，再改成自己的文字與連結。</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>流程</th>
                <th>步驟數</th>
                <th>使用中</th>
                <th>最後修改</th>
              </tr>
            </thead>
            <tbody>
              {list.map((flow) => (
                <tr key={flow.id}>
                  <td>
                    <Link href={`/app/flows/${flow.id}`} className="font-medium underline-offset-2 hover:underline">
                      {flow.name}
                    </Link>
                  </td>
                  <td className="tabular-nums">{parseFlowDefinition(flow.definition).nodes.length}</td>
                  <td className="muted">{usage.get(flow.id) ? `${usage.get(flow.id)} 個活動或規則` : "尚未使用"}</td>
                  <td className="muted whitespace-nowrap">{formatDateTime(flow.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

export default function FlowsPage(props: PageProps<"/app/flows">) {
  return (
    <>
      <PageHeader
        title="私訊流程"
        description="流程決定私訊的內容與順序：先說什麼、給什麼按鈕、要不要收集 Email、什麼時候轉真人。留言活動與私訊規則都會用到。"
      />
      <Suspense fallback={<PageSkeleton rows={3} />}>
        <FlowList searchParams={props.searchParams} />
      </Suspense>

      <section>
        <h2 className="section-title">建立新流程</h2>
        <p className="muted mt-1 mb-4 text-[0.9rem]">挑一個最接近的範本，建立後每一步都可以修改。</p>
        <div className="border-line bg-surface divide-line-soft divide-y rounded-lg border">
          {FLOW_TEMPLATES.map((template) => (
            <form key={template.id} action={createFlowAction} className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-4">
              <input type="hidden" name="template" value={template.id} />
              <div className="min-w-0 flex-1 basis-64">
                <p className="font-medium">{template.name}</p>
                <p className="muted text-[0.9rem]">{template.description}</p>
              </div>
              <SubmitButton className="btn btn-sm">用這個範本</SubmitButton>
            </form>
          ))}
          <form action={createFlowAction} className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-4">
            <input type="hidden" name="template" value="" />
            <div className="min-w-0 flex-1 basis-64">
              <p className="font-medium">空白流程</p>
              <p className="muted text-[0.9rem]">從第一步開始自己安排。</p>
            </div>
            <SubmitButton className="btn btn-sm">從空白開始</SubmitButton>
          </form>
        </div>
      </section>
    </>
  );
}
