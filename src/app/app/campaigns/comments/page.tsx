import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { retryCommentAction } from "@/app/actions/campaigns";
import { ActionButton } from "@/components/form-bits";
import { ChannelName, EmptyState, formatDateTime, PageHeader, PageSkeleton } from "@/components/page";
import { pageInstead, Pager } from "@/components/pager";
import { t } from "@/i18n/app";
import { requireContext } from "@/lib/auth";
import { COMMENTS_PER_PAGE, listComments, type CommentState } from "@/lib/comment-log";
import { readPage, readParam } from "@/lib/contact-list";

export const metadata: Metadata = { title: t.comments.title };

const text = t.comments;
const FILTERS = Object.keys(text.filters) as (keyof typeof text.filters)[];
const STATE_CLASS: Record<CommentState, string> = { failed: "status status-alert", waiting: "status status-warn", skipped: "status", done: "status status-on" };

function href(filter: keyof typeof text.filters, page = 1) {
  const params = new URLSearchParams();
  if (filter !== "all") params.set("show", filter);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return `/app/campaigns/comments${query ? `?${query}` : ""}`;
}

/** 一則公開回覆或私訊送得怎麼樣 */
function Sent({ label, status, error }: { label: string; status: string | null; error: string | null }) {
  if (!status) return null;
  return (
    <p>
      {label}：{text.message[status as keyof typeof text.message] ?? status}
      {error ? <span className={status === "failed" ? "text-alert" : "muted"}>（{error}）</span> : null}
    </p>
  );
}

async function Content({ searchParams }: PageProps<"/app/campaigns/comments">) {
  const [ctx, params] = await Promise.all([requireContext(), searchParams]);
  const filter = FILTERS.find((f) => f === readParam(params.show)) ?? "all";
  const page = readPage(params.page);
  const result = await listComments(ctx.db, ctx.workspace.id, filter === "all" ? null : filter, page).catch((err: Error) => {
    console.error("[comments]", err.message);
    return null;
  });
  if (!result) {
    return (
      <p role="alert" className="notice notice-error">
        {text.loadError}
      </p>
    );
  }
  const { rows, total } = result;
  const instead = pageInstead(page, total, COMMENTS_PER_PAGE);
  if (instead) redirect(href(filter, instead));
  if (rows.length === 0 && filter === "all") return <EmptyState title={text.empty}>{text.emptyBody}</EmptyState>;

  return (
    <>
      <nav aria-label={text.title} className="mb-4 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link key={f} href={href(f)} aria-current={f === filter ? "page" : undefined} className={`btn btn-sm ${f === filter ? "btn-primary" : ""}`}>
            {text.filters[f]}
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        <EmptyState
          title={text.noMatch}
          action={
            <Link href={href("all")} className="btn">
              {text.showAll}
            </Link>
          }
        />
      ) : (
        <ul className="panel divide-line-soft divide-y">
          {rows.map((c) => (
            <li key={c.id} className="px-4 py-4 sm:px-5">
              <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-1">
                <p className="min-w-0 font-medium [overflow-wrap:anywhere]">{c.contact?.display_name || (c.contact?.username ? `@${c.contact.username}` : text.unknown)}</p>
                <span className={STATE_CLASS[c.state]}>{text.state[c.state]}</span>
              </div>
              <p className="mt-1 [overflow-wrap:anywhere] whitespace-pre-wrap">{c.body || <span className="muted">{text.noText}</span>}</p>
              <div className="muted mt-1.5 space-y-0.5 text-[0.88rem] [overflow-wrap:anywhere]">
                {c.note ? <p>{c.note}</p> : null}
                {c.state === "failed" && !c.public_status && !c.private_status ? <p>{text.processFailed}</p> : null}
                <Sent label={text.publicReply} status={c.public_status} error={c.public_error} />
                <Sent label={text.privateReply} status={c.private_status} error={c.private_error} />
                <p className="faint">
                  {formatDateTime(c.created_at)}　{c.channel ? <ChannelName channel={c.channel} /> : null}
                  {c.campaign ? `　${c.campaign.name}` : ""}
                </p>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {c.can_retry ? <ActionButton action={retryCommentAction.bind(null, c.id)}>{text.retry}</ActionButton> : null}
                <Link href={`/app/inbox?c=${c.contact_id}`} className="btn btn-sm btn-ghost">
                  {text.openChat}
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Pager page={page} pageCount={Math.max(1, Math.ceil(total / COMMENTS_PER_PAGE))} href={(n) => href(filter, n)} />
    </>
  );
}

export default function CommentsPage(props: PageProps<"/app/campaigns/comments">) {
  return (
    <>
      <Link href="/app/campaigns" className="muted text-[0.88rem] underline underline-offset-2">
        {text.back}
      </Link>
      <div className="mt-1">
        <PageHeader title={text.title} description={text.description} />
      </div>
      <Suspense fallback={<PageSkeleton />}>
        <Content {...props} />
      </Suspense>
    </>
  );
}
