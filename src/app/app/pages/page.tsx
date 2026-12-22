import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { pageInstead, Pager } from "@/components/pager";
import { EmptyState, formatDateTime, PageHeader, PageSkeleton } from "@/components/page";
import { CopyLink } from "@/components/pages/copy-link";
import { t } from "@/i18n/app";
import { appUrl } from "@/lib/app-url";
import { requireContext } from "@/lib/auth";
import { readPage } from "@/lib/contact-list";
import { listPages, PAGES_PER_PAGE } from "@/lib/pages/lists";
import type { PageKind } from "@/lib/pages/types";

export const metadata: Metadata = { title: t.pages.title };

const STATUS_CLASS = { draft: "status", live: "status status-on", paused: "status status-warn", ended: "status" } as const;

const href = (page: number) => (page > 1 ? `/app/pages?page=${page}` : "/app/pages");

type Search = Pick<PageProps<"/app/pages">, "searchParams">;

async function List({ searchParams }: Search) {
  const [ctx, params] = await Promise.all([requireContext(), searchParams]);
  const current = readPage(params.page);
  const data = await listPages(ctx.supabase, ctx.workspace.id, current).catch((err: Error) => {
    console.error("[pages]", err.message);
    return null;
  });
  if (!data) {
    return (
      <p role="alert" className="notice notice-error">
        {t.pages.loadError}
      </p>
    );
  }
  const instead = pageInstead(current, data.total, PAGES_PER_PAGE);
  if (instead) redirect(href(instead));
  if (data.rows.length === 0) {
    return (
      <EmptyState
        title={t.pages.empty}
        action={
          <Link href="/app/pages/new" className="btn btn-primary">
            {t.home.startCta}
          </Link>
        }
      >
        {t.pages.emptyBody}
      </EmptyState>
    );
  }
  const now = new Date().getTime();
  return (
    <>
    <ul className="panel divide-line-soft divide-y">
      {data.rows.map((page) => {
        const ended = page.status === "live" && page.ends_at !== null && Date.parse(page.ends_at) <= now;
        const status = ended ? "ended" : (page.status as keyof typeof STATUS_CLASS);
        const url = `${appUrl()}/p/${page.slug}`;
        return (
          <li key={page.id} className="flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-4 sm:px-5">
            <div className="min-w-0 flex-1 basis-60">
              <Link href={`/app/pages/${page.id}`} className="font-medium underline-offset-2 [overflow-wrap:anywhere] hover:underline">
                {page.title}
              </Link>
              <p className="muted mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.88rem]">
                <span className={STATUS_CLASS[status]}>{t.pages.status[status]}</span>
                <span>{t.pages.kinds[page.kind as PageKind]}</span>
                <span>{t.pages.fans(page.fans)}</span>
                {page.ends_at ? <span>{t.pages.endsAt(formatDateTime(page.ends_at))}</span> : null}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {status === "live" ? (
                <>
                  <CopyLink url={url} />
                  <a href={url} target="_blank" rel="noopener" className="btn btn-sm">
                    {t.pages.open}
                  </a>
                </>
              ) : null}
              <Link href={`/app/pages/${page.id}`} className="btn btn-sm">
                {t.pages.edit}
              </Link>
            </div>
          </li>
        );
      })}
    </ul>
    <Pager page={current} pageCount={Math.ceil(data.total / PAGES_PER_PAGE)} href={href} />
    </>
  );
}

export default function PagesPage({ searchParams }: Search) {
  return (
    <>
      <PageHeader
        title={t.pages.title}
        description={t.pages.description}
        actions={
          <Link href="/app/pages/new" className="btn btn-primary">
            {t.pages.create}
          </Link>
        }
      />
      <Suspense fallback={<PageSkeleton />}>
        <List searchParams={searchParams} />
      </Suspense>
    </>
  );
}
