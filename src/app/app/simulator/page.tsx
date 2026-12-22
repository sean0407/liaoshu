import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { EmptyState, PageHeader, PageSkeleton } from "@/components/page";
import { Simulator } from "@/components/simulator";
import { requireContext } from "@/lib/auth";

export const metadata: Metadata = { title: "模擬測試" };

async function Content() {
  const ctx = await requireContext();
  const { data: channels } = await ctx.supabase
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
        模擬帳號不會連到真實的 Instagram 或 Facebook，專門用來測試活動與流程。
      </EmptyState>
    );
  }
  return <Simulator channels={channels} />;
}

export default function SimulatorPage() {
  return (
    <>
      <PageHeader
        title="模擬測試"
        description="扮演顧客在貼文留言、傳私訊、點按鈕，確認活動與流程的實際效果。這裡的訊息不會送到真實的 Instagram 或 Facebook。"
      />
      <Suspense fallback={<PageSkeleton />}>
        <Content />
      </Suspense>
    </>
  );
}
