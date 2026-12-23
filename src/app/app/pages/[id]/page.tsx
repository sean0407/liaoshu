import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/page";
import { DrawPanel } from "@/components/pages/draw-panel";
import { PageEditor } from "@/components/pages/page-editor";
import { t } from "@/i18n/app";
import { appUrl } from "@/lib/app-url";
import { requireContext } from "@/lib/auth";
import { isUuid } from "@/lib/contact-list";
import { toTaipeiInput } from "@/lib/pages/draft";
import { loadDraws } from "@/lib/pages/lists";
import { pageContentSchema, readLocale } from "@/lib/pages/types";
import { officialUrl } from "@/lib/site";

export const metadata: Metadata = { title: t.editor.editTitle };

/** 上線過的抽獎活動才有開獎區。data：null 是讀不到 */
function Draw({ data, row, winners }: { data: Awaited<ReturnType<typeof loadDraws>> | null; row: { id: string; slug: string; ends_at: string | null }; winners: number }) {
  if (!data) {
    return (
      <p role="alert" className="notice notice-error mb-6">
        {t.draw.loadError}
      </p>
    );
  }
  const ended = row.ends_at !== null && Date.parse(row.ends_at) <= new Date().getTime();
  return <DrawPanel pageId={row.id} proofUrl={`/p/${row.slug}/draw`} winners={winners} endsAt={row.ends_at} ended={ended} {...data} />;
}

async function Content({ params, searchParams }: PageProps<"/app/pages/[id]">) {
  const [ctx, { id }, { done }] = await Promise.all([requireContext(), params, searchParams]);
  if (!isUuid(id)) notFound();
  const { data: row, error } = await ctx.db.from("activity_pages").select("*").eq("id", id).maybeSingle();
  if (error) {
    return (
      <p role="alert" className="notice notice-error">
        {t.pages.loadError}
      </p>
    );
  }
  if (!row) notFound();
  const content = pageContentSchema.parse(row.content);
  const raffle = content.kind === "draw" && row.status !== "draft";
  const [{ data: line }, draws] = await Promise.all([
    ctx.db.from("channels").select("id, name, status").eq("workspace_id", ctx.workspace.id).eq("platform", "line").eq("mode", "live").order("created_at"),
    raffle
      ? loadDraws(ctx.db, ctx.workspace.id, row.id).catch((err: Error) => {
          console.error("[pages]", err.message);
          return null;
        })
      : null,
  ]);
  return (
    <>
      <header className="mb-6">
        <Link href="/app/pages" className="muted text-[0.88rem] underline underline-offset-2">
          {t.home.allPages}
        </Link>
        <h1 className="page-title mt-1 [overflow-wrap:anywhere]">{row.title}</h1>
      </header>
      {row.blocked_at ? (
        <p role="status" className="notice notice-error mb-6">
          {t.editor.blocked}
        </p>
      ) : null}
      {raffle ? <Draw data={draws} row={row} winners={content.winners} /> : null}
      <PageEditor
        key={row.id}
        fresh={done === "made"}
        blocked={row.blocked_at !== null}
        drawn={(draws?.draws.length ?? 0) > 0}
        initial={{
          id: row.id,
          status: row.status as "draft" | "live" | "paused",
          title: row.title,
          locale: readLocale(row.locale),
          content,
          tags: row.tags.join("，"),
          endsAt: toTaipeiInput(row.ends_at),
          url: `${appUrl()}/p/${row.slug}`,
          lineChannelId: row.line_channel_id ?? "",
          searchListed: row.search_listed,
        }}
        searchOpen={officialUrl() !== null}
        lineChannels={(line ?? []).map((c) => ({ id: c.id, name: c.name, ready: c.status === "connected" }))}
      />
    </>
  );
}

export default function EditPagePage(props: PageProps<"/app/pages/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}
