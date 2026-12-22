import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { t } from "@/i18n/app";
import { setNeedsHumanAction } from "@/app/actions/contacts";
import { ActionButton } from "@/components/form-bits";
import { InboxReplyForm } from "@/components/inbox-reply-form";
import { EmptyState, formatDateTime, PageHeader, PageSkeleton, platformLabel } from "@/components/page";
import { Thread } from "@/components/thread";
import { requireContext } from "@/lib/auth";
import { contactName, isUuid, readParam } from "@/lib/contact-list";
import { MESSAGE_COLUMNS, toThreadMessage } from "@/lib/thread";

export const metadata: Metadata = { title: "收件匣" };

const LIST_LIMIT = 50;
const MESSAGE_LIMIT = 200;
const WINDOW_MS = 24 * 3600 * 1000;

function inboxHref({ human, c }: { human?: boolean; c?: string | null }): string {
  const params = new URLSearchParams();
  if (human) params.set("filter", "human");
  if (c) params.set("c", c);
  const query = params.toString();
  return query ? `/app/inbox?${query}` : "/app/inbox";
}

/**
 * Meta 規定：只能在顧客最後一次傳訊後 24 小時內回覆（模擬帳號不受限）。LINE 沒有期限，但對方封鎖後就送不到。
 * 回傳表單下方要顯示的說明；不能回覆時 blockedReason 有值。
 */
function replyRule({ last_inbound_at: lastInboundAt, is_follower, channels }: { last_inbound_at: string | null; is_follower: boolean | null; channels: { platform: string; mode: string } | null }): { rule: string; blockedReason: string | null } {
  const simulated = channels?.mode === "simulated";
  if (channels?.platform === "line") {
    if (simulated) return { rule: "", blockedReason: null };
    const quiet = is_follower !== true && !(Date.now() - Date.parse(lastInboundAt ?? "") < 7 * WINDOW_MS);
    return { rule: quiet ? `${t.line.replyRule}${t.line.maybeNotFriend}` : t.line.replyRule, blockedReason: is_follower === false ? t.line.fanBlocked : null };
  }
  const rule = "平台規定只能在顧客最後一次傳訊後 24 小時內回覆。";
  const last = lastInboundAt ? Date.parse(lastInboundAt) : 0;
  if (!last) {
    return { rule, blockedReason: "這位顧客還沒有傳過私訊，平台不允許主動傳訊息給他。等他傳訊進來就能回覆。" };
  }
  if (simulated) return { rule: `${rule}這是模擬帳號，不受這個限制。`, blockedReason: null };
  if (Date.now() - last > WINDOW_MS) {
    return { rule, blockedReason: "距離顧客上次傳訊已超過 24 小時，平台不允許再傳訊息給他。等他再傳訊進來就能回覆。" };
  }
  return {
    rule: `${rule}這段對話可以回覆到 ${formatDateTime(new Date(last + WINDOW_MS).toISOString())}。`,
    blockedReason: null,
  };
}

const tabClass = (active: boolean) =>
  `rounded-md px-3 py-1.5 text-[0.93rem] whitespace-nowrap ${
    active ? "bg-jade-tint font-medium text-jade-deep" : "text-ink-soft hover:bg-line-soft hover:text-ink"
  }`;

async function Content({ searchParams }: { searchParams: PageProps<"/app/inbox">["searchParams"] }) {
  const [ctx, params] = await Promise.all([requireContext(), searchParams]);
  const db = ctx.db;
  const human = readParam(params.filter) === "human";
  const requested = readParam(params.c);
  const selectedId = isUuid(requested) ? requested : null;

  let listQuery = db
    .from("contacts")
    .select("id, external_user_id, username, display_name, needs_human, last_inbound_at, channels (name, platform, mode)")
    .not("last_inbound_at", "is", null);
  if (human) listQuery = listQuery.eq("needs_human", true);

  const [list, humanCount, selected, messageRows] = await Promise.all([
    listQuery
      .order("last_inbound_at", { ascending: false })
      .order("id", { ascending: true })
      .limit(LIST_LIMIT)
      .then((r) => r.data ?? []),
    db
      .from("contacts")
      .select("id", { count: "exact", head: true })
      .eq("needs_human", true)
      .not("last_inbound_at", "is", null)
      .then((r) => r.count ?? 0),
    selectedId
      ? db
          .from("contacts")
          .select("id, external_user_id, username, display_name, needs_human, is_follower, last_inbound_at, channels (name, platform, mode)")
          .eq("id", selectedId)
          .maybeSingle()
          .then((r) => r.data)
      : null,
    // 取最近的 200 則，再反過來變成由舊到新。
    selectedId
      ? db
          .from("messages")
          .select(MESSAGE_COLUMNS)
          .eq("contact_id", selectedId)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(MESSAGE_LIMIT)
          .then((r) => r.data ?? [])
      : [],
  ]);

  const header = <PageHeader title="收件匣" description="顧客傳來的私訊都在這裡。自動回覆處理不了的對話，可以改由真人回覆。" />;

  if (list.length === 0 && !human && !requested) {
    return (
      <>
        {header}
        <EmptyState
          title="還沒有私訊"
          action={
            <Link href="/app/simulator" className="btn btn-primary">
              到模擬測試傳一則私訊
            </Link>
          }
        >
          顧客傳私訊進來後會出現在這裡。想先看看效果，可以到模擬測試扮演顧客傳訊。
        </EmptyState>
      </>
    );
  }

  const messages = messageRows.map(toThreadMessage).reverse();
  const selectedName = selected ? contactName(selected) : "";
  const reply = selected ? replyRule(selected) : null;

  return (
    <>
      {header}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 md:grid-cols-[18rem_minmax(0,1fr)] md:items-start">
        {/* 手機：選了對話就只顯示對話，沒選就只顯示清單 */}
        <section className={requested ? "hidden md:block" : ""} aria-label="對話清單">
          <nav aria-label="篩選對話" className="mb-3 flex gap-1">
            <Link href={inboxHref({ c: selectedId })} aria-current={human ? undefined : "page"} className={tabClass(!human)}>
              全部
            </Link>
            <Link href={inboxHref({ human: true, c: selectedId })} aria-current={human ? "page" : undefined} className={tabClass(human)}>
              待真人回覆{humanCount > 0 ? `（${humanCount}）` : ""}
            </Link>
          </nav>

          <div className="panel overflow-hidden">
            {list.length === 0 ? (
              <p className="muted px-4 py-8 text-center text-[0.93rem]">
                {human ? "目前沒有顧客在等真人回覆。" : "還沒有顧客傳私訊進來。"}
              </p>
            ) : (
              <ul className="divide-line-soft divide-y">
                {list.map((contact) => {
                  const active = contact.id === selectedId;
                  return (
                    <li key={contact.id}>
                      <Link
                        href={inboxHref({ human, c: contact.id })}
                        aria-current={active ? "true" : undefined}
                        className={`block px-4 py-3 focus-visible:-outline-offset-2 ${active ? "bg-jade-tint" : "hover:bg-line-soft"}`}
                      >
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="min-w-0 truncate font-medium">{contactName(contact)}</span>
                          <span className={`shrink-0 text-[0.8rem] ${active ? "text-ink-soft" : "faint"}`}>
                            {formatDateTime(contact.last_inbound_at)}
                          </span>
                        </span>
                        <span className="mt-0.5 flex items-center justify-between gap-3 text-[0.82rem]">
                          <span className="min-w-0 truncate text-ink-soft">
                            {contact.channels
                              ? `${contact.channels.name}・${platformLabel(contact.channels.platform)}${contact.channels.mode === "simulated" ? "（模擬）" : ""}`
                              : ""}
                          </span>
                          {contact.needs_human ? <span className="status status-alert shrink-0 text-[0.8rem]">待真人回覆</span> : null}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {list.length >= LIST_LIMIT ? (
            <p className="faint mt-2 text-[0.82rem]">
              只列出最近傳訊的 {LIST_LIMIT} 位顧客。更早的對話請到
              <Link href="/app/contacts" className="underline underline-offset-2">
                {t.contacts.title}
              </Link>
              找。
            </p>
          ) : null}
        </section>

        <section className={`min-w-0 ${requested ? "" : "hidden md:block"}`} aria-label="對話內容">
          {requested ? (
            <p className="mb-3 text-[0.9rem] md:hidden">
              <Link href={inboxHref({ human })} className="text-ink-soft underline underline-offset-2 hover:text-ink">
                回到清單
              </Link>
            </p>
          ) : null}

          {!selected || !reply ? (
            <div className="panel px-6 py-12 text-center">
              {requested ? (
                <>
                  <p className="section-title">找不到這段對話</p>
                  <p className="muted mx-auto mt-1 max-w-md text-[0.93rem]">這位顧客可能已經被移除。請從清單重新選一段對話。</p>
                </>
              ) : (
                <>
                  <p className="section-title">選一段對話</p>
                  <p className="muted mx-auto mt-1 max-w-md text-[0.93rem]">從左邊的清單點一位顧客，就能看到完整對話並回覆。</p>
                </>
              )}
            </div>
          ) : (
            <div className="panel">
              <div className="border-line-soft flex flex-wrap items-start justify-between gap-x-4 gap-y-3 border-b px-4 py-3">
                <div className="min-w-0">
                  <h2 className="section-title truncate">
                    <Link href={`/app/contacts/${selected.id}`} className="underline-offset-2 hover:underline" title="查看顧客資料">
                      {selectedName}
                    </Link>
                  </h2>
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[0.84rem]">
                    {selected.channels ? (
                      <span className="text-ink-soft">
                        {selected.channels.name}・{platformLabel(selected.channels.platform)}
                        {selected.channels.mode === "simulated" ? "（模擬）" : ""}
                      </span>
                    ) : null}
                    {selected.needs_human ? (
                      <span className="status status-alert">待真人回覆，自動回覆已暫停</span>
                    ) : (
                      <span className="status status-on">自動回覆中</span>
                    )}
                  </p>
                </div>
                {selected.needs_human ? (
                  <ActionButton action={setNeedsHumanAction.bind(null, selected.id, false)}>交還給自動回覆</ActionButton>
                ) : (
                  <ActionButton action={setNeedsHumanAction.bind(null, selected.id, true)}>改由真人處理</ActionButton>
                )}
              </div>

              {messages.length === 0 ? (
                <p className="muted px-4 py-10 text-center text-[0.93rem]">這位顧客還沒有任何對話紀錄。</p>
              ) : (
                // flex-col-reverse 讓捲動位置一開始就停在最新的訊息
                <div
                  role="region"
                  aria-label={`和${selectedName}的對話紀錄`}
                  tabIndex={0}
                  className="flex max-h-[32rem] flex-col-reverse overflow-y-auto px-4 py-4 focus-visible:-outline-offset-2"
                >
                  <div>
                    {messages.length >= MESSAGE_LIMIT ? (
                      <p className="faint mb-3 text-center text-[0.8rem]">只顯示最近 {MESSAGE_LIMIT} 則</p>
                    ) : null}
                    <Thread messages={messages} showTime />
                  </div>
                </div>
              )}

              <div className="border-line-soft border-t px-4 py-3">
                <InboxReplyForm key={selected.id} contactId={selected.id} rule={reply.rule} blockedReason={reply.blockedReason} />
              </div>
            </div>
          )}
        </section>
      </div>
    </>
  );
}

export default function InboxPage(props: PageProps<"/app/inbox">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content searchParams={props.searchParams} />
    </Suspense>
  );
}
