import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { t } from "@/i18n/app";
import { deleteContactAction } from "@/app/actions/contacts";
import { ContactEditForm } from "@/components/contact-edit-form";
import { ActionButton } from "@/components/form-bits";
import { ChannelName, formatDateTime, PageHeader, PageSkeleton } from "@/components/page";
import { Thread } from "@/components/thread";
import { requireContext } from "@/lib/auth";
import { must } from "@/lib/db/must";
import { contactName, isUuid } from "@/lib/contact-list";
import { MESSAGE_COLUMNS, toThreadMessage } from "@/lib/thread";

export const metadata: Metadata = { title: "粉絲資料" };

const MESSAGE_LIMIT = 200;

async function Content({ params }: { params: PageProps<"/app/contacts/[id]">["params"] }) {
  const [ctx, { id }] = await Promise.all([requireContext(), params]);
  if (!isUuid(id)) notFound();

  const [contact, messageRows] = await Promise.all([
    ctx.db
      .from("contacts")
      .select(
        "id, external_user_id, username, display_name, email, phone, tags, is_follower, needs_human, last_inbound_at, created_at, channels (name, platform, mode)",
      )
      .eq("id", id)
      .maybeSingle()
      .then(must),
    // 取最近的 200 則，再反過來變成由舊到新。
    ctx.db
      .from("messages")
      .select(MESSAGE_COLUMNS)
      .eq("contact_id", id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(MESSAGE_LIMIT)
      .then(must),
  ]);
  if (!contact) notFound();

  const messages = messageRows.map(toThreadMessage).reverse();
  const name = contactName(contact);
  const follower = contact.is_follower === null ? "不確定" : contact.is_follower ? "已追蹤" : "沒有追蹤";

  return (
    <>
      <p className="mb-3 text-[0.9rem]">
        <Link href="/app/contacts" className="text-ink-soft underline underline-offset-2 hover:text-ink">
          {t.contacts.back}
        </Link>
      </p>
      <PageHeader
        title={name}
        description={contact.display_name && contact.username ? `@${contact.username}` : undefined}
        actions={
          contact.last_inbound_at ? (
            <Link href={`/app/inbox?c=${contact.id}`} className="btn">
              到收件匣回覆
            </Link>
          ) : null
        }
      />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[20rem_minmax(0,1fr)] md:items-start">
        <section className="panel p-5" aria-labelledby="contact-profile-title">
          <h2 id="contact-profile-title" className="section-title">
            粉絲資料
          </h2>
          <dl className="mt-3 mb-5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[0.9rem]">
            <dt className="muted">社群帳號</dt>
            <dd>{contact.channels ? <ChannelName channel={contact.channels} /> : "—"}</dd>
            <dt className="muted">是否追蹤</dt>
            <dd>{follower}</dd>
            <dt className="muted">最後傳訊</dt>
            <dd>{formatDateTime(contact.last_inbound_at)}</dd>
            <dt className="muted">加入時間</dt>
            <dd>{formatDateTime(contact.created_at)}</dd>
            {contact.needs_human ? (
              <>
                <dt className="muted">狀態</dt>
                <dd>
                  <span className="status status-alert">等真人回覆</span>
                </dd>
              </>
            ) : null}
          </dl>
          <ContactEditForm id={contact.id} tags={contact.tags} email={contact.email} phone={contact.phone} />
          <div className="border-line-soft mt-6 border-t pt-4">
            <p className="hint mb-2">粉絲要求刪除個人資料時使用。對話紀錄會一起刪除，無法復原。</p>
            <ActionButton
              action={deleteContactAction.bind(null, contact.id)}
              confirm="確定要刪除這位粉絲的所有資料嗎？對話紀錄會一起刪除，無法復原。"
              redirectTo="/app/contacts"
              className="btn btn-sm btn-danger"
            >
              刪除這位粉絲
            </ActionButton>
          </div>
        </section>

        <section className="panel min-w-0" aria-labelledby="contact-thread-title">
          <div className="border-line-soft flex flex-wrap items-baseline justify-between gap-x-4 border-b px-5 py-3">
            <h2 id="contact-thread-title" className="section-title">
              對話紀錄
            </h2>
            {messages.length >= MESSAGE_LIMIT ? <p className="faint text-[0.82rem]">只顯示最近 {MESSAGE_LIMIT} 則</p> : null}
          </div>
          {messages.length === 0 ? (
            <p className="muted px-5 py-8 text-center text-[0.93rem]">這位粉絲還沒有任何留言或私訊紀錄。</p>
          ) : (
            <div className="px-5 py-4">
              <Thread messages={messages} showTime />
            </div>
          )}
        </section>
      </div>
    </>
  );
}

export default function ContactPage(props: PageProps<"/app/contacts/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content params={props.params} />
    </Suspense>
  );
}
