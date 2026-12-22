import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { FlowEditor } from "@/components/flow-editor";
import { PageSkeleton } from "@/components/page";
import { requireContext } from "@/lib/auth";
import { parseFlowDefinition } from "@/lib/flow/types";

export const metadata: Metadata = { title: "編輯私訊流程" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function Content({ params }: { params: PageProps<"/app/flows/[id]">["params"] }) {
  const [ctx, { id }] = await Promise.all([requireContext(), params]);
  if (!UUID.test(id)) notFound();

  const [{ data: flow }, { count: campaigns }, { count: dmRules }] = await Promise.all([
    ctx.supabase.from("flows").select("id, name, definition").eq("id", id).maybeSingle(),
    ctx.supabase.from("campaigns").select("id", { count: "exact", head: true }).eq("flow_id", id),
    ctx.supabase.from("dm_rules").select("id", { count: "exact", head: true }).eq("flow_id", id),
  ]);
  if (!flow) notFound();

  return (
    <>
      <header className="mb-6">
        <Link href="/app/flows" className="muted text-[0.88rem] underline underline-offset-2">
          回到私訊流程
        </Link>
        <h1 className="page-title mt-1">編輯私訊流程</h1>
        <p className="muted mt-1 max-w-2xl text-[0.93rem]">
          由上往下安排每一步。顧客會從第 1 步開始，每一步用「接著」決定下一步要去哪裡。
        </p>
      </header>
      <FlowEditor
        flowId={flow.id}
        initialName={flow.name}
        initialDefinition={parseFlowDefinition(flow.definition)}
        usedBy={{ campaigns: campaigns ?? 0, dmRules: dmRules ?? 0 }}
      />
    </>
  );
}

export default function FlowPage(props: PageProps<"/app/flows/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content params={props.params} />
    </Suspense>
  );
}
