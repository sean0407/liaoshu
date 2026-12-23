import "server-only";
import { encryptSecret } from "../crypto";
import type { Db } from "../db/client";
import { withinLimit } from "../plans";
import { hasRoom } from "../subrequests";
import { exchangeCode, fetchUserId, listAccounts, subscribeAccount, type GrantedAccount } from "./oauth";
import type { OAuthPlatform } from "../platforms";

// 授權完成後，把商家選的帳號連進工作區。

export type ConnectResult =
  | { result: "token-failed" | "failed" | "no-accounts" }
  | { result: "connected"; connected: number; limit: number; taken: number; failed: number; more: number };

/** 連一個帳號最多用幾次對外連線：查詢、新增、再數一次、存權杖、記授權、訂閱、更新，失敗時撤回 */
const ACCOUNT_COST = 8;

export async function connectAccounts(db: Db, workspace: { id: string; channels: number | null }, platform: OAuthPlatform, code: string): Promise<ConnectResult> {
  const user = await exchangeCode(platform, code);
  // 記下是誰授權的：他之後要求刪除資料時，才找得到要刪哪些帳號。
  const grantedBy = user && (await fetchUserId(platform, user.token));
  if (!user || !grantedBy) return { result: "token-failed" };
  const accounts = await listAccounts(platform, user);
  if (!accounts) return { result: "failed" };
  if (accounts.length === 0) return { result: "no-accounts" };

  const countLive = async (): Promise<number | null> => {
    const { count, error } = await db.from("channels").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id).eq("platform", platform).eq("mode", "live");
    return error ? null : count;
  };
  // 數不出目前用了幾個帳號時不連結任何新帳號，避免超過方案上限。
  const existing = await countLive();
  if (existing === null) return { result: "failed" };
  let used = existing;
  const total = { connected: 0, limit: 0, taken: 0, failed: 0, more: 0 };

  const connect = async (account: GrantedAccount): Promise<Exclude<keyof typeof total, "more">> => {
    const { externalId, name, username, avatar: avatar_url } = account;
    const { data: current, error: findError } = await db.from("channels").select("id, workspace_id").eq("platform", platform).eq("external_id", externalId).maybeSingle();
    if (findError) return "failed";
    if (current && current.workspace_id !== workspace.id) return "taken";
    if (!current && !withinLimit(workspace.channels, used)) return "limit";

    // 順序：先確定帳號列存在 → 存權杖 → 訂閱事件 → 最後才標成「已連結」。
    // 中間任何一步失敗，帳號都不會是「已連結但沒有權杖」的狀態。
    let id = current?.id;
    if (!id) {
      const { data: created } = await db
        .from("channels")
        .insert({ workspace_id: workspace.id, platform, mode: "live", external_id: externalId, name, username, avatar_url, status: "error", status_detail: "連結尚未完成，請重新連結這個帳號" })
        .select("id")
        .single();
      if (!created) return "failed";
      id = created.id;
      // 新增後再數一次：同時有兩次授權在跑時，超過上限的那個撤回。
      const after = await countLive();
      if (after === null || !withinLimit(workspace.channels, after - 1)) {
        await db.from("channels").delete().eq("id", id);
        return after === null ? "failed" : "limit";
      }
      used += 1;
    }

    const now = new Date().toISOString();
    // 先記是誰授權的再存權杖：只成功一半時，最多是多記一個授權人，不會有「權杖換了卻不知道是誰的」。
    const granted = await db.from("channel_grants").upsert({ channel_id: id, fb_user_id: grantedBy, granted_at: now });
    const failed = granted.error ?? (await db.from("channel_secrets").upsert({ channel_id: id, access_token_enc: encryptSecret(account.token), token_expires_at: account.expiresAt, updated_at: now })).error;
    if (failed) {
      // 既有帳號保留原本的狀態。新帳號撤回；撤回失敗的話它會顯示「連結尚未完成」，商家可以移除或重新連結。
      if (!current && !(await db.from("channels").delete().eq("id", id)).error) used -= 1;
      return "failed";
    }

    const subscribed = await subscribeAccount(platform, externalId, account.token);
    if (!subscribed.ok) {
      await db
        .from("channels")
        .update({ status: "error", status_detail: `無法訂閱事件通知：${subscribed.error.message}`.slice(0, 300) })
        .eq("id", id);
      return "failed";
    }
    const { error } = await db.from("channels").update({ name, username, avatar_url, status: "connected", status_detail: null }).eq("id", id);
    return error ? "failed" : "connected";
  };

  // 一次連不完時，再授權一次要能接著做：還沒連好的排前面，其次是最久沒更新權杖的。
  const { data: known, error: knownError } = await db.from("channels").select("external_id, status, channel_secrets (updated_at)").eq("workspace_id", workspace.id).eq("platform", platform).eq("mode", "live");
  if (knownError) return { result: "failed" };
  const updated = new Map(known.map((c) => [c.external_id, c.status === "connected" ? Date.parse([c.channel_secrets].flat()[0]?.updated_at ?? "") || 0 : 0]));
  accounts.sort((x, y) => (updated.get(x.externalId) ?? 0) - (updated.get(y.externalId) ?? 0));

  for (const [index, account] of accounts.entries()) {
    if (!hasRoom(ACCOUNT_COST)) {
      total.more = accounts.length - index;
      break;
    }
    total[await connect(account)] += 1;
  }
  return { result: "connected", ...total };
}
