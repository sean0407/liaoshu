import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { t } from "@/i18n/app";
import { List, ListItem } from "@/components/list";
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

  let query = ctx.db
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
    // 標籤選單：從最近更新、有標籤的粉絲整理出來。
    ctx.db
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
  const loadFailed = result.error !== null && result.error.code !== "PGRST103";

  const tagOptions = [...new Set(tagRows.flatMap((row) => row.tags))].sort((a, b) => a.localeCompare(b, "zh-Hant"));
  if (tag && !tagOptions.includes(tag)) tagOptions.unshift(tag);

  return (
    <>
      <PageHeader
        title={t.contacts.title}
        description="留過言或傳過私訊的人，會自動加進來。"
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
          title="這一頁沒有粉絲"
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
          title="找不到符合的粉絲"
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
          title="還沒有粉絲"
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
          <List label={t.contacts.title}>
            {rows.map((contact) => (
              <ListItem
                key={contact.id}
                title={
                  <Link href={`/app/contacts/${contact.id}`} className="underline-offset-2 hover:underline">
                    {contactName(contact)}
                  </Link>
                }
                status={contact.needs_human ? <span className="status status-alert">等真人回覆</span> : null}
                actions={
                  <Link href={`/app/inbox?c=${contact.id}`} className="btn btn-sm">
                    {t.comments.openChat}
                  </Link>
                }
              >
                <p className="muted flex flex-wrap gap-x-4">
                  {contact.display_name && contact.username ? <span>@{contact.username}</span> : null}
                  {contact.channels ? <ChannelName channel={contact.channels} /> : null}
                  {contact.last_inbound_at ? <span>{formatDateTime(contact.last_inbound_at)} 傳訊</span> : null}
                </p>
                {contact.email || contact.phone ? <p>{[contact.email, contact.phone].filter(Boolean).join("　")}</p> : null}
                {contact.tags.length > 0 ? (
                  <ul className="flex flex-wrap gap-1.5 pt-1">
                    {contact.tags.map((tag) => (
                      <li key={tag} className="min-w-0">
                        <Link href={contactsHref("/app/contacts", { q, tag })} className="tag tag-wrap hover:bg-jade-tint" title={`只看「${tag}」的粉絲`}>
                          {tag}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </ListItem>
            ))}
          </List>

          <nav aria-label="分頁" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[0.9rem]">
            <p className="muted">
              共 {total.toLocaleString("zh-TW")} 位粉絲，第 {page}／{pageCount} 頁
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
