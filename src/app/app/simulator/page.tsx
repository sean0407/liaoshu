import type { Metadata } from "next";
import { Suspense } from "react";
import { TryOutButton } from "@/components/channel-forms";
import { EmptyState, PageHeader, PageSkeleton } from "@/components/page";
import { Simulator } from "@/components/simulator";
import { t } from "@/i18n/app";
import { requireContext } from "@/lib/auth";
import { must } from "@/lib/db/must";
import { readParam } from "@/lib/contact-list";

export const metadata: Metadata = { title: t.nav.simulator };

async function Content({ searchParams }: Pick<PageProps<"/app/simulator">, "searchParams">) {
  const [ctx, params] = await Promise.all([requireContext(), searchParams]);
  const channels = await ctx.db
    .from("channels")
    .select("id, name, platform")
    .eq("mode", "simulated")
    .order("created_at", { ascending: true })
    .then(must);

  if (channels.length === 0) {
    return (
      <EmptyState
        title={t.tryOut.title}
        action={<TryOutButton next="/app/simulator" />}
      >
        {t.tryOut.simulator}
      </EmptyState>
    );
  }
  return <Simulator channels={channels} initial={readParam(params.channel)} />;
}

export default function SimulatorPage({ searchParams }: PageProps<"/app/simulator">) {
  return (
    <>
      <PageHeader
        title={t.nav.simulator}
        description="扮演粉絲試一次。這裡的訊息不會真的送出去。"
      />
      <Suspense fallback={<PageSkeleton />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </>
  );
}
