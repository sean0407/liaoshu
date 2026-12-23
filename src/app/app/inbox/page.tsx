import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { t } from "@/i18n/app";
import { markHandledAction, setNeedsHumanAction } from "@/app/actions/contacts";
import { ActionButton } from "@/components/form-bits";
import { ContactEditForm } from "@/components/contact-edit-form";
import { AiSwitch } from "@/components/ai-switch";
import { InboxReplyForm, type Draft } from "@/components/inbox-reply-form";
import { EmptyState, formatDateTime, PageHeader, PageSkeleton, platformLabel } from "@/components/page";
import { Thread } from "@/components/thread";
import { requireContext } from "@/lib/auth";
import { openPages } from "@/lib/pages/lists";
import { contactName, isUuid, readParam } from "@/lib/contact-list";
import { appUrl } from "@/lib/app-url";
import { pushPublicKey } from "@/lib/push";
import { MESSAGE_COLUMNS, toThreadMessage } from "@/lib/thread";

export const metadata: Metadata = { title: t.inbox.title };

const LIST_LIMIT = 50;
const MESSAGE_LIMIT = 200;
const WINDOW_MS = 24 * 3600 * 1000;

function inboxHref({ all, c }: { all?: boolean; c?: string | null }): string {
  const params = new URLSearchParams();
  if (all) params.set("filter", "all");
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
  if (channels?.platform === "threads") return { rule: t.threads.rule, blockedReason: null };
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
  const all = readParam(params.filter) === "all";
  const requested = readParam(params.c);
  const selectedId = isUuid(requested) ? requested : null;

  let listQuery = db
    .from("contacts")
    .select("id, external_user_id, username, display_name, needs_human, last_inbound_at, waiting_since, waiting_reason, channels (name, platform, mode)");
  // 等最久的排最前面：Meta 的帳號超過 24 小時就不能回了。
  listQuery = all
    ? listQuery.not("last_inbound_at", "is", null).order("last_inbound_at", { ascending: false })
    : listQuery.not("waiting_since", "is", null).order("waiting_since", { ascending: true });

  const [list, waitingCount, anyChat, selected, messageRows, aiChannels, paused] = await Promise.all([
    listQuery
      .order("id", { ascending: true })
      .limit(LIST_LIMIT)
      .then((r) => r.data ?? []),
    db
      .from("contacts")
      .select("id", { count: "exact", head: true })
      .not("waiting_since", "is", null)
      .then((r) => r.count ?? 0),
    db
      .from("contacts")
      .select("id")
      .not("last_inbound_at", "is", null)
      .limit(1)
      .then((r) => (r.data ?? []).length > 0),
    selectedId
      ? db
          .from("contacts")
          .select("id, external_user_id, username, display_name, needs_human, is_follower, last_inbound_at, waiting_since, created_at, email, phone, tags, ai_drafts (id, body, question, reason, topic), channels (name, platform, mode)")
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
    db.from("channels").select("id", { count: "exact", head: true }).eq("ai_enabled", true).then((r) => r.count ?? 0),
    db.from("workspaces").select("ai_paused").eq("id", ctx.workspace.id).single().then((r) => r.data?.ai_paused ?? false),
  ]);

  const header = (
    <PageHeader
      title={t.inbox.title}
      description={t.inbox.description}
      actions={
        pushPublicKey() ? (
          <Link href="/app/settings#notifications" className="btn btn-sm">
            {t.inbox.phone}
          </Link>
        ) : null
      }
    />
  );

  if (!anyChat && !requested) {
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
  const threads = selected?.channels?.platform === "threads";
  // Threads：最近幾則粉絲的回覆都可以選來回；活動選上線中的
  const targets = threads ? messages.filter((m) => m.kind === "comment").slice(-10).reverse().map(({ id, body }) => ({ id, body })) : [];
  const pages = threads ? (await openPages(db, ctx.workspace.id)).map((p) => ({ title: p.title, url: `${appUrl()}/p/${p.slug}` })) : [];
  const rule = selected ? replyRule(selected) : null;
  const reply = rule && threads && targets.length === 0 ? { ...rule, blockedReason: t.threads.noTarget } : rule;

  return (
    <>
      {/* 手機看對話時，畫面留給對話 */}
      <div className={requested ? "hidden md:block" : ""}>
        {header}
        {aiChannels > 0 ? <AiSwitch paused={paused} /> : null}
      </div>
      <div data-wide className={`grid grid-cols-[minmax(0,1fr)] gap-5 md:grid-cols-[16rem_minmax(0,1fr)] md:items-start ${selected ? "xl:grid-cols-[18rem_minmax(0,1fr)_18rem]" : "xl:grid-cols-[18rem_minmax(0,1fr)]"}`}>
        {/* 手機：選了對話就只顯示對話，沒選就只顯示清單 */}
        <section className={requested ? "hidden md:block" : ""} aria-label="對話清單">
          <nav aria-label="篩選對話" className="mb-3 flex gap-1">
            <Link href={inboxHref({ c: selectedId })} aria-current={all ? undefined : "page"} className={tabClass(!all)}>
              {t.inbox.waiting}
              {waitingCount > 0 ? `（${waitingCount}）` : ""}
            </Link>
            <Link href={inboxHref({ all: true, c: selectedId })} aria-current={all ? "page" : undefined} className={tabClass(all)}>
              {t.inbox.all}
            </Link>
          </nav>

          <div className="panel overflow-hidden">
            {list.length === 0 ? (
              <div className="px-4 py-8 text-center text-[0.93rem]">
                <p className="muted">{all ? "還沒有顧客傳私訊進來。" : t.inbox.none}</p>
                {all ? null : (
                  <Link href={inboxHref({ all: true })} className="mt-1 inline-block underline underline-offset-2">
                    {t.inbox.showAll}
                  </Link>
                )}
              </div>
            ) : (
              <ul className="divide-line-soft divide-y">
                {list.map((contact) => {
                  const active = contact.id === selectedId;
                  return (
                    <li key={contact.id}>
                      <Link
                        href={inboxHref({ all, c: contact.id })}
                        aria-current={active ? "true" : undefined}
                        className={`block px-4 py-3 focus-visible:-outline-offset-2 ${active ? "bg-jade-tint" : "hover:bg-line-soft"}`}
                      >
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="min-w-0 truncate font-medium">{contactName(contact)}</span>
                          <span className={`shrink-0 text-[0.8rem] ${active ? "text-ink-soft" : "faint"}`}>
                            {formatDateTime(all ? contact.last_inbound_at : contact.waiting_since)}
                          </span>
                        </span>
                        <span className="mt-0.5 flex items-center justify-between gap-3 text-[0.82rem]">
                          <span className="min-w-0 truncate text-ink-soft">
                            {contact.channels
                              ? `${contact.channels.name}・${platformLabel(contact.channels.platform)}${contact.channels.mode === "simulated" ? "（模擬）" : ""}`
                              : ""}
                          </span>
                          {contact.waiting_reason ? (
                            <span className="status status-alert shrink-0 text-[0.8rem]">{t.inbox.why[contact.waiting_reason as keyof typeof t.inbox.why]}</span>
                          ) : null}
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
              {all ? `只列出最近傳訊的 ${LIST_LIMIT} 位顧客。` : `只列出等最久的 ${LIST_LIMIT} 位顧客。`}其他對話請到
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
              <Link href={inboxHref({ all })} className="text-ink-soft underline underline-offset-2 hover:text-ink">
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
                    {threads ? null : selected.needs_human ? (
                      <span className="status status-alert">自動回覆已停止</span>
                    ) : (
                      <span className="status status-on">自動回覆中</span>
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {selected.waiting_since ? <ActionButton action={markHandledAction.bind(null, selected.id)}>{t.inbox.handled}</ActionButton> : null}
                  {threads ? null : selected.needs_human ? (
                    <ActionButton action={setNeedsHumanAction.bind(null, selected.id, false)}>交還給自動回覆</ActionButton>
                  ) : (
                    <ActionButton action={setNeedsHumanAction.bind(null, selected.id, true)}>改由真人處理</ActionButton>
                  )}
                </div>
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
                <InboxReplyForm key={selected.id} draft={selected.ai_drafts as Draft | null} contactId={selected.id} rule={reply.rule} blockedReason={reply.blockedReason} open={threads ? { targets, pages } : undefined} />
              </div>
            </div>
          )}
        </section>

        {selected ? (
          <section className="panel hidden p-4 xl:block" aria-labelledby="inbox-contact-title">
            <h2 id="inbox-contact-title" className="section-title mb-3">
              {t.contacts.details}
            </h2>
            <ContactEditForm key={selected.id} id={selected.id} tags={selected.tags} email={selected.email} phone={selected.phone} />
            <Link href={`/app/contacts/${selected.id}`} className="mt-4 inline-block text-[0.9rem] underline underline-offset-2">
              {t.contacts.more}
            </Link>
          </section>
        ) : null}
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
