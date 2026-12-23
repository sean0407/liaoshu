import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { pageInstead, Pager } from "@/components/pager";
import { List, ListItem } from "@/components/list";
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

async function Content({ searchParams }: Search) {
  const [ctx, params] = await Promise.all([requireContext(), searchParams]);
  const current = readPage(params.page);
  const data = await listPages(ctx.db, ctx.workspace.id, current).catch((err: Error) => {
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
      <List label={t.pages.title}>
        {data.rows.map((page) => {
          const ended = page.status === "live" && page.ends_at !== null && Date.parse(page.ends_at) <= now;
          const status = ended ? "ended" : (page.status as keyof typeof STATUS_CLASS);
          const url = `${appUrl()}/p/${page.slug}`;
          return (
            <ListItem
              key={page.id}
              title={
                <Link href={`/app/pages/${page.id}`} className="underline-offset-2 hover:underline">
                  {page.title}
                </Link>
              }
              status={<span className={STATUS_CLASS[status]}>{t.pages.status[status]}</span>}
              actions={
                <>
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
                </>
              }
            >
              <p className="muted flex flex-wrap gap-x-4">
                <span>{t.pages.kinds[page.kind as PageKind]}</span>
                <span>{t.pages.fans(page.fans)}</span>
                {page.ends_at ? <span>{t.pages.endsAt(formatDateTime(page.ends_at))}</span> : null}
              </p>
            </ListItem>
          );
        })}
      </List>
      <Pager page={current} pageCount={Math.ceil(data.total / PAGES_PER_PAGE)} href={href} />
    </>
  );
}

export default function PagesPage({ searchParams }: Search) {
  return (
    <>
      <PageHeader
        title={t.pages.title}
        actions={
          <Link href="/app/pages/new" className="btn btn-primary">
            {t.pages.create}
          </Link>
        }
      />
      <Suspense fallback={<PageSkeleton />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </>
  );
}
