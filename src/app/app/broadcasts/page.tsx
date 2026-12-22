import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ChannelName, EmptyState, formatDateTime, PageHeader, PageSkeleton } from "@/components/page";
import { StopBroadcast } from "@/components/stop-broadcast";
import { RefreshWhile } from "@/components/refresh-while";
import { t } from "@/i18n/app";
import { requireContext } from "@/lib/auth";
import { newsletterReady } from "@/lib/email/send";

export const metadata: Metadata = { title: t.broadcasts.title };

const text = t.broadcasts;
const STATUS = { sending: "status status-warn", done: "status status-on", partly: "status status-warn", failed: "status status-alert", stopped: "status" } as const;

async function Content({ searchParams }: { searchParams: PageProps<"/app/broadcasts">["searchParams"] }) {
  const [{ db, workspace }, { done }] = await Promise.all([requireContext(), searchParams]);
  const [{ data: rows, error }, { count: lines }, { data: pause }] = await Promise.all([
    db
      .from("broadcasts")
      .select("id, kind, tag, subject, body, status, total, sent, failed, bounced, complained, error, created_at, channel:channels (name, platform, mode)")
      .eq("workspace_id", workspace.id)
      .order("created_at", { ascending: false })
      .limit(100),
    db.from("channels").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id).eq("platform", "line"),
    db.from("email_pauses").select("reason").eq("workspace_id", workspace.id).is("released_at", null).maybeSingle(),
  ]);
  if (error) {
    return (
      <p role="alert" className="notice notice-error">
        {text.loadError}
      </p>
    );
  }
  const create = (
    <Link href="/app/broadcasts/new" className="btn btn-primary">
      {text.create}
    </Link>
  );
  if (rows.length === 0) {
    return lines || newsletterReady() ? (
      <EmptyState title={text.empty} action={create}>
        {text.emptyBody}
      </EmptyState>
    ) : (
      <EmptyState
        title={text.needLine}
        action={
          <Link href="/app/channels/line" className="btn btn-primary">
            {t.line.connect}
          </Link>
        }
      >
        {text.needLineBody}
      </EmptyState>
    );
  }
  return (
    <>
      <RefreshWhile active={rows.some((row) => row.status === "sending")} />
      {done === "sent" ? (
        <p role="status" className="notice notice-info mb-4">
          {text.sent}
        </p>
      ) : null}
      {pause ? (
        <div role="alert" className="notice notice-warn mb-4">
          <p className="font-medium">{text.paused}</p>
          <p>{text.pausedBody[pause.reason as "bounced" | "complained"]}</p>
        </div>
      ) : null}
      <div className="mb-4">{create}</div>
      <ul className="panel divide-line-soft divide-y">
        {rows.map((row) => {
          const status = row.status === "done" && (row.failed > 0 || row.error) ? "partly" : (row.status as keyof typeof STATUS);
          const skipped = row.status === "done" ? row.total - row.sent - row.failed : 0;
          const problems = [skipped > 0 ? text.skipped(skipped) : "", text.mailProblems(row.bounced, row.complained)].filter(Boolean).join("、");
          return (
            <li key={row.id} className="px-4 py-4 sm:px-5">
              <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-1">
                <p className="min-w-0 font-medium [overflow-wrap:anywhere]">{text.audience(row.tag)}</p>
                <span className={STATUS[status]}>{text.status[status]}</span>
              </div>
              <p className="muted mt-0.5 text-[0.88rem]">
                {formatDateTime(row.created_at)}　{text.counts(row.sent, row.total)}
                {problems ? `　${problems}` : ""}
              </p>
              {row.channel ? (
                <div className="text-[0.86rem]">
                  <ChannelName channel={row.channel} />
                </div>
              ) : row.kind === "email" ? (
                <p className="text-[0.86rem]">{text.email}</p>
              ) : null}
              <p className="mt-2 line-clamp-3 whitespace-pre-line [overflow-wrap:anywhere]">{row.subject ?? row.body}</p>
              {row.error ? <p className={`mt-1 text-[0.88rem] [overflow-wrap:anywhere] ${status === "sending" || status === "stopped" ? "muted" : "text-alert"}`}>{row.error}</p> : null}
              {status === "sending" ? <StopBroadcast id={row.id} /> : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}

export default function BroadcastsPage({ searchParams }: PageProps<"/app/broadcasts">) {
  return (
    <>
      <PageHeader title={text.title} description={text.description} />
      <Suspense fallback={<PageSkeleton />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </>
  );
}
