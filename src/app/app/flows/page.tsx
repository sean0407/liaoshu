import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createFlowAction } from "@/app/actions/flows";
import { SubmitButton } from "@/components/form-bits";
import { List, ListItem } from "@/components/list";
import { EmptyState, formatDateTime, PageHeader, PageSkeleton } from "@/components/page";
import { t } from "@/i18n/app";
import { requireContext } from "@/lib/auth";
import { must } from "@/lib/db/must";
import { FLOW_TEMPLATES } from "@/lib/flow/templates";
import { parseFlowDefinition, type FlowDefinition } from "@/lib/flow/types";

export const metadata: Metadata = { title: t.nav.flows };

async function FlowList({ searchParams }: { searchParams: PageProps<"/app/flows">["searchParams"] }) {
  const [ctx, params] = await Promise.all([requireContext(), searchParams]);
  const [list, campaigns, rules] = await Promise.all([
    ctx.db.from("flows").select("id, name, definition, updated_at").order("updated_at", { ascending: false }).limit(200).then(must),
    ctx.db.from("campaigns").select("flow_id").not("flow_id", "is", null).limit(1000).then(must),
    ctx.db.from("dm_rules").select("flow_id").limit(1000).then(must),
  ]);
  const usage = new Map<string, number>();
  for (const row of [...campaigns, ...rules]) {
    if (row.flow_id) usage.set(row.flow_id, (usage.get(row.flow_id) ?? 0) + 1);
  }

  return (
    <>
      {params.error === "create" ? <p className="notice notice-error mb-5">無法建立流程，請再試一次。</p> : null}
      {list.length > 0 ? (
        <div className="mb-9">
          <List label={t.nav.flows}>
            {list.map((flow) => (
              <ListItem
                key={flow.id}
                title={
                  <Link href={`/app/flows/${flow.id}`} className="underline-offset-2 hover:underline">
                    {flow.name}
                  </Link>
                }
                actions={
                  <Link href={`/app/flows/${flow.id}`} className="btn btn-sm">
                    {t.pages.edit}
                  </Link>
                }
              >
                <p className="muted flex flex-wrap gap-x-4">
                  <span>{parseFlowDefinition(flow.definition).nodes.length} 步</span>
                  <span>{usage.get(flow.id) ? `${usage.get(flow.id)} 組回覆或規則在用` : "還沒有用到"}</span>
                  <span>{formatDateTime(flow.updated_at)} 修改</span>
                </p>
              </ListItem>
            ))}
          </List>
        </div>
      ) : (
        <div className="mb-9">
          <EmptyState title="還沒有私訊流程">從下面挑一個範本開始，再改成自己的文字與連結。</EmptyState>
        </div>
      )}
    </>
  );
}

/** 範本長什麼樣子：粉絲收到的第一則 */
function TemplateChat({ definition }: { definition: FlowDefinition }) {
  const first = definition.nodes.find((node) => node.id === definition.start);
  if (first?.type !== "message") return null;
  return (
    <div className="mt-2 grid max-w-xs justify-items-start gap-1.5">
      <p className="bubble bubble-in">{first.text.replace("{{name}}", "小安")}</p>
      <p className="flex flex-wrap gap-1.5">
        {[...first.buttons, ...first.quickReplies].map((button) => (
          <span key={button.title} className="bubble-chip">
            {button.title}
          </span>
        ))}
      </p>
    </div>
  );
}

export default function FlowsPage(props: PageProps<"/app/flows">) {
  return (
    <>
      <PageHeader
        title={t.nav.flows}
      />
      <Suspense fallback={<PageSkeleton rows={3} />}>
        <FlowList searchParams={props.searchParams} />
      </Suspense>

      <section>
        <h2 className="section-title">建立新流程</h2>
        <div className="panel divide-line-soft mt-3 divide-y">
          {FLOW_TEMPLATES.map((template) => (
            <form key={template.id} action={createFlowAction} className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-4 sm:px-5">
              <input type="hidden" name="template" value={template.id} />
              <div className="min-w-0 flex-1 basis-64">
                <p className="font-medium">{template.name}</p>
                <TemplateChat definition={template.definition} />
              </div>
              <SubmitButton className="btn btn-sm">用這個範本</SubmitButton>
            </form>
          ))}
          <form action={createFlowAction} className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-4 sm:px-5">
            <input type="hidden" name="template" value="" />
            <div className="min-w-0 flex-1 basis-64">
              <p className="font-medium">空白流程</p>
            </div>
            <SubmitButton className="btn btn-sm">從空白開始</SubmitButton>
          </form>
        </div>
      </section>
    </>
  );
}
