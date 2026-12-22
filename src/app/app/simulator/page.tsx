import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { EmptyState, PageHeader, PageSkeleton } from "@/components/page";
import { Simulator } from "@/components/simulator";
import { requireContext } from "@/lib/auth";
import { readParam } from "@/lib/contact-list";

export const metadata: Metadata = { title: "模擬測試" };

async function Content({ searchParams }: Pick<PageProps<"/app/simulator">, "searchParams">) {
  const [ctx, params] = await Promise.all([requireContext(), searchParams]);
  const { data: channels } = await ctx.db
    .from("channels")
    .select("id, name, platform")
    .eq("mode", "simulated")
    .order("created_at", { ascending: true });

  if (!channels || channels.length === 0) {
    return (
      <EmptyState
        title="先建立一個模擬帳號"
        action={
          <Link href="/app/channels" className="btn btn-primary">
            前往社群帳號
          </Link>
        }
      >
        模擬帳號不會連到真實的平台，專門用來測試留言回覆與流程。
      </EmptyState>
    );
  }
  return <Simulator channels={channels} initial={readParam(params.channel)} />;
}

export default function SimulatorPage({ searchParams }: PageProps<"/app/simulator">) {
  return (
    <>
      <PageHeader
        title="模擬測試"
        description="扮演顧客在貼文留言、傳私訊、點按鈕，確認留言回覆與流程的實際效果。這裡的訊息不會真的送出去。"
      />
      <Suspense fallback={<PageSkeleton />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </>
  );
}
