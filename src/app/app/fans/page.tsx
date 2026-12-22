import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { deleteFanAction } from "@/app/actions/pages";
import { ActionButton } from "@/components/form-bits";
import { sourceName } from "@/components/pages/fan-harvest";
import { pageInstead, Pager } from "@/components/pager";
import { EmptyState, formatDateTime, PageHeader, PageSkeleton, platformLabel } from "@/components/page";
import { t } from "@/i18n/app";
import { requireContext } from "@/lib/auth";
import { contactName, isUuid, readPage, readParam } from "@/lib/contact-list";
import { FANS_PER_PAGE, fanTags, listFans } from "@/lib/pages/lists";
import type { Answer } from "@/lib/pages/types";

export const metadata: Metadata = { title: t.fans.title };

const text = t.fans;

function href(filters: { q: string; tag: string; from: string }, page = 1) {
  const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/app/fans?${query}` : "/app/fans";
}

async function Content({ searchParams }: { searchParams: PageProps<"/app/fans">["searchParams"] }) {
  const [ctx, params] = await Promise.all([requireContext(), searchParams]);
  const q = readParam(params.q);
  const tag = readParam(params.tag, 200);
  const from = isUuid(readParam(params.from)) ? readParam(params.from) : "";
  const page = readPage(params.page);
  const filtered = Boolean(q || tag || from);
  const db = ctx.db;

  const [result, pages, tags] = await Promise.all([
    listFans(db, ctx.workspace.id, { q, tag, from, page }).catch((err: Error) => {
      console.error("[fans]", err.message);
      return null;
    }),
    db.from("activity_pages").select("id, title").eq("workspace_id", ctx.workspace.id).order("created_at", { ascending: false }).limit(200),
    fanTags(db, ctx.workspace.id),
  ]);

  const { rows, total } = result ?? { rows: [], total: 0 };
  const pageCount = Math.max(1, Math.ceil(total / FANS_PER_PAGE));
  const filters = { q, tag, from };

  if (!result) {
    return (
      <p role="alert" className="notice notice-error">
        {text.loadError}
      </p>
    );
  }
  const instead = pageInstead(page, total, FANS_PER_PAGE);
  if (instead) redirect(href(filters, instead));
  if (rows.length === 0 && !filtered) {
    return (
      <EmptyState
        title={text.empty}
        action={
          <Link href="/app/pages" className="btn btn-primary">
            {t.home.allPages}
          </Link>
        }
      >
        {text.emptyBody}
      </EmptyState>
    );
  }

  return (
    <>
      <form method="get" action="/app/fans" role="search" className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
        <input type="search" name="q" defaultValue={q} maxLength={100} aria-label={text.search} placeholder={text.search} className="field col-span-2 md:col-span-1" />
        <select name="tag" defaultValue={tag} aria-label={text.allTags} className="field">
          <option value="">{text.allTags}</option>
          {tags.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <select name="from" defaultValue={from} aria-label={text.allPages} className="field">
          <option value="">{text.allPages}</option>
          {(pages.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
        <div className="col-span-2 flex gap-2 md:col-span-1">
          <button type="submit" className="btn">
            {text.apply}
          </button>
          {filtered ? (
            <Link href="/app/fans" className="btn btn-ghost">
              {text.clear}
            </Link>
          ) : null}
        </div>
      </form>

      {rows.length === 0 ? (
        <EmptyState title={text.noMatch}>{text.noMatchBody}</EmptyState>
      ) : (
        <>
          <p className="muted mb-2 flex flex-wrap gap-x-4 text-[0.88rem] [overflow-wrap:anywhere]">
            {text.count(total.toLocaleString("zh-TW"))}
            {tag && !q && !from ? (
              <Link href={`/app/broadcasts/new?tag=${encodeURIComponent(tag)}`} className="min-w-0 text-jade-deep underline underline-offset-2">
                {t.broadcasts.toFans(tag)}
              </Link>
            ) : null}
          </p>
          <ul className="panel divide-line-soft divide-y">
            {rows.map((fan) => {
              const mail = fan.contact_points.find((c) => c.kind === "email");
              const email = mail?.value;
              const reachable = fan.contact_points.some((c) => !c.opted_out_at);
              const name = fan.display_name || email || (fan.contacts[0] ? contactName(fan.contacts[0]) : "—");
              return (
                <li key={fan.id} className="px-4 py-4 sm:px-5">
                  <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-1">
                    <p className="min-w-0 font-medium [overflow-wrap:anywhere]">{name}</p>
                    <span className={reachable ? "status status-ripe" : "status"}>{reachable ? text.reachable : text.optedOut}</span>
                  </div>
                  <p className="muted mt-0.5 text-[0.88rem] [overflow-wrap:anywhere]">
                    {fan.display_name && email ? `${email}　` : ""}
                    {formatDateTime(fan.first_reachable_at)}　{text.from(sourceName(fan.page?.title, fan.source))}
                  </p>
                  {mail?.stop_reason ? <p className="muted text-[0.88rem]">{text.stopped[mail.stop_reason as keyof typeof text.stopped]}</p> : null}
                  {fan.contacts.length > 0 ? (
                    <p className="mt-0.5 flex flex-wrap gap-x-4 text-[0.88rem] [overflow-wrap:anywhere]">
                      {fan.contacts.map((contact) => (
                        <Link key={contact.id} href={`/app/inbox?c=${contact.id}`} className="min-w-0 text-jade-deep underline underline-offset-2">
                          {platformLabel(contact.channels?.platform ?? "")}：{contactName(contact)}
                        </Link>
                      ))}
                    </p>
                  ) : null}
                  {fan.tags.length > 0 ? (
                    <ul className="mt-2 flex flex-wrap gap-1.5">
                      {fan.tags.map((name) => (
                        <li key={name} className="min-w-0">
                          <Link href={href({ q: "", tag: name, from: "" })} className="tag tag-wrap hover:bg-jade-tint">
                            {name}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <details className="mt-2 text-[0.92rem]">
                    <summary className="w-fit cursor-pointer text-jade-deep underline underline-offset-2">{fan.page_entries.length > 0 ? text.answers : text.more}</summary>
                    <div className="mt-2 space-y-3 [overflow-wrap:anywhere]">
                      {fan.page_entries.map((entry) => {
                        const answers = (entry.answers ?? []) as Answer[];
                        return (
                          <div key={entry.id}>
                            <p className="muted text-[0.86rem]">
                              {entry.activity_pages?.title}　{formatDateTime(entry.confirmed_at)}
                            </p>
                            {answers.length === 0 ? <p>{text.noAnswers}</p> : null}
                            <dl>
                              {answers.map((a, i) => (
                                <div key={i} className="mt-1">
                                  <dt className="muted">{a.question}</dt>
                                  <dd>{a.answer}</dd>
                                </div>
                              ))}
                            </dl>
                          </div>
                        );
                      })}
                      <ActionButton action={deleteFanAction.bind(null, fan.id)} confirm={text.deleteConfirm(name)} className="btn btn-sm btn-danger">
                        {text.delete}
                      </ActionButton>
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <Pager page={page} pageCount={pageCount} href={(n) => href(filters, n)} />
    </>
  );
}

export default function FansPage({ searchParams }: PageProps<"/app/fans">) {
  return (
    <>
      <PageHeader title={text.title} description={text.description} />
      <Suspense fallback={<PageSkeleton />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </>
  );
}
