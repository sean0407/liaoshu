import "server-only";
import { decryptSecret } from "../crypto";
import type { Db } from "../db/client";
import { SIM_POSTS } from "../sim-users";
import { graphRequest } from "./client";
import type { MetaPlatform } from "../platforms";

export type Post = { id: string; text: string; at: string | null };

/** 這個帳號最近的貼文，給商家挑要自動回覆哪幾篇。讀不到時回傳 null。 */
export async function recentPosts(db: Db, channel: { id: string; platform: MetaPlatform; mode: string; external_id: string }): Promise<Post[] | null> {
  if (channel.mode === "simulated") return SIM_POSTS.map((id, i) => ({ id, text: `模擬貼文 ${i + 1}`, at: null }));
  const { data: secret } = await db.from("channel_secrets").select("access_token_enc").eq("channel_id", channel.id).maybeSingle();
  if (!secret) return null;
  const [edge, fields] = channel.platform === "instagram" ? ["media", "id,caption,timestamp"] : ["posts", "id,message,created_time"];
  type Item = { id: string; caption?: string; message?: string; timestamp?: string; created_time?: string };
  const res = await graphRequest<{ data?: Item[] }>("GET", `/${channel.external_id}/${edge}`, decryptSecret(secret.access_token_enc), undefined, { fields, limit: "25" });
  if (!res.ok) {
    console.error("[meta] 讀不到貼文：", res.error.message);
    return null;
  }
  return (res.data.data ?? []).map((p) => ({ id: p.id, text: (p.caption ?? p.message ?? "").replace(/\s+/g, " ").trim().slice(0, 80), at: p.timestamp ?? p.created_time ?? null }));
}
