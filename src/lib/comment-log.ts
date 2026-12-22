import type { Db } from "./db/client";

// 留言紀錄：每則留言回覆了沒有。用登入者自己的連線，受 RLS 限制。

export const COMMENTS_PER_PAGE = 30;
export type CommentState = "failed" | "waiting" | "skipped" | "done";

/** 頁碼超過範圍時 PostgREST 回的代碼 */
const OUT_OF_RANGE = "PGRST103";

const required = <T>(value: T | null): T => {
  if (value === null) throw new Error("留言紀錄缺少必要的欄位");
  return value;
};

export async function listComments(db: Db, workspaceId: string, state: CommentState | null, page: number) {
  const base = (head: boolean) => {
    const query = db.from("comment_log").select("*", { count: "exact", head }).eq("workspace_id", workspaceId);
    return state ? query.eq("state", state) : query;
  };
  const { data, count, error } = await base(false)
    .order("created_at", { ascending: false })
    .order("id")
    .range((page - 1) * COMMENTS_PER_PAGE, page * COMMENTS_PER_PAGE - 1);
  if (error?.code === OUT_OF_RANGE) {
    const all = await base(true);
    if (all.error) throw new Error(`無法計算留言數：${all.error.message}`);
    return { rows: [], total: all.count ?? 0 };
  }
  if (error) throw new Error(`無法讀取留言紀錄：${error.message}`);
  if (data.length === 0) return { rows: [], total: count ?? 0 };

  const ids = (values: (string | null)[]) => [...new Set(values.filter((v) => v !== null))];
  const [contacts, campaigns, channels] = await Promise.all([
    db.from("contacts").select("id, username, display_name").in("id", ids(data.map((r) => r.contact_id))),
    db.from("campaigns").select("id, name").in("id", ids(data.map((r) => r.campaign_id))),
    db.from("channels").select("id, name, platform, mode").in("id", ids(data.map((r) => r.channel_id))),
  ]);
  return {
    total: count ?? 0,
    rows: data.map((r) => ({
      ...r,
      id: required(r.id),
      contact_id: required(r.contact_id),
      created_at: required(r.created_at),
      state: required(r.state) as CommentState,
      contact: contacts.data?.find((c) => c.id === r.contact_id) ?? null,
      campaign: campaigns.data?.find((c) => c.id === r.campaign_id) ?? null,
      channel: channels.data?.find((c) => c.id === r.channel_id) ?? null,
    })),
  };
}
