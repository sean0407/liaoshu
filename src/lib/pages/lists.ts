import { t } from "@/i18n/app";
import { contactName, tagArrayLiteral } from "../contact-list";
import type { Db } from "../db/client";

// 後台的活動列表與粉絲名單查詢。用登入者自己的連線，受 RLS 限制。


/** 頁碼超過範圍時 PostgREST 回的代碼。這時不會附上總數，要另外再數一次。 */
const OUT_OF_RANGE = "PGRST103";

export const FANS_PER_PAGE = 50;
export const PAGES_PER_PAGE = 50;

/** 活動列表的一頁，附上每個活動完成的人數。超過最後一頁時回傳空的 rows。 */
export async function listPages(db: Db, workspaceId: string, page: number) {
  const { data, count, error } = await db
    .from("activity_pages")
    .select("id, slug, title, status, ends_at, kind:content->>kind", { count: "exact" })
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false })
    .order("id")
    .range((page - 1) * PAGES_PER_PAGE, page * PAGES_PER_PAGE - 1);
  if (error?.code === OUT_OF_RANGE) {
    const all = await db.from("activity_pages").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId);
    if (all.error) throw new Error(`無法計算活動數：${all.error.message}`);
    return { rows: [], total: all.count ?? 0 };
  }
  if (error) throw new Error(`無法讀取活動：${error.message}`);
  const pages = data;
  if (pages.length === 0) return { rows: [], total: count ?? 0 };
  const counts = await db.rpc("page_entry_counts", { p_workspace: workspaceId }).in("page_id", pages.map((p) => p.id));
  if (counts.error) throw new Error(`無法計算完成人數：${counts.error.message}`);
  const totals = new Map(counts.data.map((row) => [row.page_id, row.total]));
  return { rows: pages.map((p) => ({ ...p, fans: totals.get(p.id) ?? 0 })), total: count ?? 0 };
}

/** 現在開著、還沒截止的活動有幾個 */
export async function countOpenPages(db: Db, workspaceId: string): Promise<number> {
  const { count, error } = await db.from("activity_pages").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).eq("status", "live").or(`ends_at.is.null,ends_at.gt.${new Date().toISOString()}`);
  if (error) throw new Error(`無法計算上線中的活動：${error.message}`);
  return count ?? 0;
}

/** 粉絲現在打得開的活動，給商家附在回覆裡 */
export async function openPages(db: Db, workspaceId: string): Promise<{ title: string; slug: string }[]> {
  const { data, error } = await db
    .from("activity_pages")
    .select("title, slug")
    .eq("workspace_id", workspaceId)
    .eq("status", "live")
    .or(`ends_at.is.null,ends_at.gt.${new Date().toISOString()}`)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw new Error(`無法讀取活動：${error.message}`);
  return data;
}

export type FanFilters = { q: string; tag: string; from: string; page: number };

/** 符合篩選條件的粉絲 */
function matchingFans(db: Db, workspaceId: string, { q, tag, from }: Omit<FanFilters, "page">) {
  let query = db.rpc("search_people", { p_workspace: workspaceId, p_query: q }, { count: "exact" });
  if (tag) query = query.contains("tags", tagArrayLiteral(tag));
  if (from) query = query.eq("source_page_id", from);
  return query;
}

/** 匯出用，一次一批，新的在前 */
export async function fansToExport(db: Db, workspaceId: string, filters: Omit<FanFilters, "page">, offset: number, size: number) {
  const { data, error } = await matchingFans(db, workspaceId, filters)
    .select("id, display_name, tags, source, first_reachable_at, contact_points (kind, value, opted_out_at), contacts (display_name, username, channels (platform)), page_entries (answers, confirmed_at, activity_pages (title)), page:activity_pages (title)")
    .order("first_reachable_at", { ascending: false })
    .order("id")
    .order("confirmed_at", { referencedTable: "page_entries", ascending: false })
    .range(offset, offset + size - 1);
  if (error?.code === OUT_OF_RANGE) return [];
  if (error) throw new Error(`無法匯出粉絲名單：${error.message}`);
  return data;
}

/** 粉絲名單的一頁。超過最後一頁時回傳空的 rows。 */
export async function listFans(db: Db, workspaceId: string, { page, ...filters }: FanFilters) {
  const people = () => matchingFans(db, workspaceId, filters);
  const { data, count, error } = await people()
    .select(
      "id, display_name, tags, source, first_reachable_at, contact_points (kind, value, opted_out_at, stop_reason), contacts (id, username, display_name, external_user_id, channels (platform)), page_entries (id, answers, confirmed_at, activity_pages (title)), page:activity_pages (title)",
    )
    .order("first_reachable_at", { ascending: false })
    .order("id")
    .order("confirmed_at", { referencedTable: "page_entries", ascending: false })
    .range((page - 1) * FANS_PER_PAGE, page * FANS_PER_PAGE - 1);
  if (error?.code === OUT_OF_RANGE) {
    const all = await people().select("id").limit(1);
    if (all.error) throw new Error(`無法計算粉絲人數：${all.error.message}`);
    return { rows: [], total: all.count ?? 0 };
  }
  if (error) throw new Error(`無法讀取粉絲名單：${error.message}`);
  return { rows: data, total: count ?? 0 };
}

export type FreshFan = { id: string; name: string; tags: string[]; pageId: string | null; source: string | null; title: string | null; contactId: string | null };

/** 這段時間新加入、現在還能聯絡的粉絲，新的在前 */
export async function freshFans(db: Db, workspaceId: string, since: string, limit: number): Promise<FreshFan[]> {
  const { data, error } = await db
    .from("people")
    .select("id, display_name, tags, source, source_page_id, contact_points!inner (kind, value), contacts (id, username, display_name, external_user_id), page:activity_pages (title)")
    .eq("workspace_id", workspaceId)
    .gte("first_reachable_at", since)
    .not("contact_points.verified_at", "is", null)
    .is("contact_points.opted_out_at", null)
    .order("first_reachable_at", { ascending: false })
    .order("id")
    .limit(limit);
  if (error) throw new Error(`無法讀取新粉絲：${error.message}`);
  return data.map(({ contact_points, contacts, page, ...fan }) => ({
    id: fan.id,
    name: fan.display_name || contact_points.find((c) => c.kind === "email")?.value || (contacts[0] ? contactName(contacts[0]) : t.inbox.someone),
    tags: fan.tags,
    pageId: fan.source_page_id,
    source: fan.source_page_id ? null : fan.source,
    title: page?.title ?? null,
    contactId: contacts[0]?.id ?? null,
  }));
}

/** 粉絲身上有的標籤，給篩選用。看最近更新的 1,000 位。 */
export async function fanTags(db: Db, workspaceId: string): Promise<string[]> {
  const { data } = await db.from("people").select("tags").eq("workspace_id", workspaceId).not("tags", "eq", "{}").order("updated_at", { ascending: false }).limit(1000);
  return [...new Set((data ?? []).flatMap((r) => r.tags))].sort((a, b) => a.localeCompare(b, "zh-TW"));
}

/** 一個抽獎活動的登記人數與每次抽獎的紀錄，舊的在前 */
export async function loadDraws(db: Db, workspaceId: string, pageId: string) {
  const [pool, draws] = await Promise.all([
    db.rpc("draw_pool", { p_workspace: workspaceId, p_page: pageId }),
    db
      .from("page_draws")
      .select(
        "id, kind, pool, drawn_at, winner_tag, page_draw_winners (id, position, people (id, display_name, contact_points (kind, value, value_key, opted_out_at, contact_id), page_entries (email_key)))",
      )
      .eq("workspace_id", workspaceId)
      .eq("page_id", pageId)
      // 只取參加這個活動用的信箱，不帶出這個人參加過哪些別的活動。
      .eq("page_draw_winners.people.page_entries.page_id", pageId)
      .order("drawn_at")
      .order("position", { referencedTable: "page_draw_winners" }),
  ]);
  const error = pool.error ?? draws.error;
  if (error) throw new Error(`無法讀取抽獎紀錄：${error.message}`);
  return {
    pool: pool.data ?? 0,
    draws: (draws.data ?? []).map(({ page_draw_winners, ...draw }) => ({
      ...draw,
      winners: page_draw_winners.map(({ id, position, people }) => ({ id, position, person: people && winnerContact(people) })),
    })),
  };
}

type Winner = {
  display_name: string | null;
  contact_points: { kind: string; value: string; value_key: string; opted_out_at: string | null; contact_id: string | null }[];
  page_entries: { email_key: string | null }[];
};

/** 聯絡得獎者用的信箱與 LINE 對話。信箱先用他參加這個活動的那一個；已經退出就換其他還能聯絡的。 */
export function winnerContact({ display_name, contact_points, page_entries }: Winner) {
  const used = new Set(page_entries.map((e) => e.email_key));
  const emails = contact_points.filter((c) => c.kind === "email").sort((a, b) => Number(used.has(b.value_key)) - Number(used.has(a.value_key)));
  return {
    name: display_name,
    email: (emails.find((c) => !c.opted_out_at) ?? emails[0])?.value ?? null,
    lineContact: contact_points.find((c) => c.kind === "line" && !c.opted_out_at)?.contact_id ?? null,
    reachable: contact_points.some((c) => !c.opted_out_at),
  };
}

export type DrawRecord = Awaited<ReturnType<typeof loadDraws>>["draws"][number];
