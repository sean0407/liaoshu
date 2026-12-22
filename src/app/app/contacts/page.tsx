import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { t } from "@/i18n/app";
import { ChannelName, EmptyState, formatDateTime, PageHeader, PageSkeleton } from "@/components/page";
import { requireContext } from "@/lib/auth";
import { contactName, contactSearchFilter, contactsHref, readPage, readParam, tagArrayLiteral } from "@/lib/contact-list";

export const metadata: Metadata = { title: t.contacts.title };

const PAGE_SIZE = 50;

async function Content({ searchParams }: { searchParams: PageProps<"/app/contacts">["searchParams"] }) {
  const [ctx, params] = await Promise.all([requireContext(), searchParams]);
  const q = readParam(params.q);
  const tag = readParam(params.tag, 30);
  const page = readPage(params.page);
  const filtered = Boolean(q || tag);

  let query = ctx.supabase
    .from("contacts")
    .select(
      "id, external_user_id, username, display_name, email, phone, tags, needs_human, last_inbound_at, channels (name, platform, mode)",
      { count: "exact" },
    );
  const search = contactSearchFilter(q);
  if (search) query = query.or(search);
  if (tag) query = query.contains("tags", tagArrayLiteral(tag));

  const [result, tagRows] = await Promise.all([
    query
      .order("last_inbound_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1),
    // 標籤選單：從最近更新、有標籤的顧客整理出來。
    ctx.supabase
      .from("contacts")
      .select("tags")
      .not("tags", "eq", "{}")
      .order("updated_at", { ascending: false })
      .limit(1000)
      .then((r) => r.data ?? []),
  ]);

  const rows = result.data ?? [];
  const total = result.count ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  // 頁碼超出範圍時查詢會失敗（沒有那一頁），這種情況不算載入錯誤。
  const loadFailed = Boolean(result.error) && page === 1;

  const tagOptions = [...new Set(tagRows.flatMap((row) => row.tags))].sort((a, b) => a.localeCompare(b, "zh-Hant"));
  if (tag && !tagOptions.includes(tag)) tagOptions.unshift(tag);

  return (
    <>
      <PageHeader
        title={t.contacts.title}
        description="留過言或傳過私訊的顧客都會自動加進來。可以依名稱、帳號、Email 或標籤找人。"
        actions={
          <a href={contactsHref("/app/contacts/export", { q, tag })} className="btn">
            匯出 CSV
          </a>
        }
      />

      <form method="get" action="/app/contacts" role="search" className="mb-4 flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-56">
          <label className="label" htmlFor="contact-q">
            搜尋
          </label>
          <input
            id="contact-q"
            name="q"
            type="search"
            defaultValue={q}
            maxLength={100}
            placeholder="名稱、帳號或 Email"
            className="field"
          />
        </div>
        <div className="min-w-0 basis-44">
          <label className="label" htmlFor="contact-tag">
            標籤
          </label>
          <select id="contact-tag" name="tag" defaultValue={tag} className="field">
            <option value="">全部標籤</option>
            {tagOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="btn">
          搜尋
        </button>
        {filtered ? (
          <Link href="/app/contacts" className="btn btn-ghost">
            清除條件
          </Link>
        ) : null}
      </form>

      {loadFailed ? (
        <p role="alert" className="notice notice-error">
          {t.contacts.loadFailed}
        </p>
      ) : rows.length === 0 && page > 1 ? (
        <EmptyState
          title="這一頁沒有顧客"
          action={
            <Link href={contactsHref("/app/contacts", { q, tag })} className="btn">
              回到第 1 頁
            </Link>
          }
        >
          名單可能已經變動，請回到第 1 頁重新查看。
        </EmptyState>
      ) : rows.length === 0 && filtered ? (
        <EmptyState
          title="找不到符合的顧客"
          action={
            <Link href="/app/contacts" className="btn">
              清除條件
            </Link>
          }
        >
          換個關鍵字或標籤試試看。
        </EmptyState>
      ) : rows.length === 0 ? (
        <EmptyState
          title="還沒有顧客"
          action={
            <Link href="/app/simulator" className="btn btn-primary">
              到模擬測試試試看
            </Link>
          }
        >
          有人在貼文留言或傳私訊進來後，會自動出現在這裡。
        </EmptyState>
      ) : (
        <>
          <div className="panel overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>顧客</th>
                  <th>社群帳號</th>
                  <th>標籤</th>
                  <th>Email</th>
                  <th>電話</th>
                  <th>最後傳訊</th>
                  <th>狀態</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((contact) => (
                  <tr key={contact.id}>
                    <td>
                      <Link
                        href={`/app/contacts/${contact.id}`}
                        className="block max-w-56 font-medium underline-offset-2 hover:underline"
                      >
                        {contactName(contact)}
                      </Link>
                      {contact.display_name && contact.username ? (
                        <span className="faint block text-[0.82rem]">@{contact.username}</span>
                      ) : null}
                    </td>
                    <td className="min-w-40">
                      {contact.channels ? <ChannelName channel={contact.channels} /> : <span className="faint">—</span>}
                    </td>
                    <td className="min-w-48">
                      {contact.tags.length > 0 ? (
                        <span className="flex max-w-xs flex-wrap gap-1">
                          {contact.tags.map((t) => (
                            <Link
                              key={t}
                              href={contactsHref("/app/contacts", { q, tag: t })}
                              className="tag tag-wrap hover:bg-line"
                              title={`只看「${t}」的顧客`}
                            >
                              {t}
                            </Link>
                          ))}
                        </span>
                      ) : (
                        <span className="faint">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap">{contact.email ?? <span className="faint">—</span>}</td>
                    <td className="whitespace-nowrap">{contact.phone ?? <span className="faint">—</span>}</td>
                    <td className="muted whitespace-nowrap">{formatDateTime(contact.last_inbound_at)}</td>
                    <td>
                      {contact.needs_human ? (
                        <Link href={`/app/inbox?c=${contact.id}`} className="status status-alert underline-offset-2 hover:underline">
                          待真人回覆
                        </Link>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <nav aria-label="分頁" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[0.9rem]">
            <p className="muted">
              共 {total.toLocaleString("zh-TW")} 位顧客，第 {page}／{pageCount} 頁
            </p>
            {pageCount > 1 ? (
              <div className="flex gap-2">
                {page > 1 ? (
                  <Link href={contactsHref("/app/contacts", { q, tag, page: page - 1 })} className="btn btn-sm" rel="prev">
                    上一頁
                  </Link>
                ) : null}
                {page < pageCount ? (
                  <Link href={contactsHref("/app/contacts", { q, tag, page: page + 1 })} className="btn btn-sm" rel="next">
                    下一頁
                  </Link>
                ) : null}
              </div>
            ) : null}
          </nav>
        </>
      )}
    </>
  );
}

export default function ContactsPage(props: PageProps<"/app/contacts">) {
  return (
    <Suspense fallback={<PageSkeleton rows={6} />}>
      <Content searchParams={props.searchParams} />
    </Suspense>
  );
}
