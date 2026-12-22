import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";

export type AdminDb = SupabaseClient<Database>;

let cached: AdminDb | null = null;

/**
 * 伺服器專用、不受 RLS 限制的連線。只給 Webhook 處理、發送佇列與平台管理使用；
 * 每一次查詢都要自己帶上 workspace_id 或 channel_id 條件。
 */
export function adminDb(): AdminDb {
  if (cached) return cached;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("Supabase 環境變數未設定（NEXT_PUBLIC_SUPABASE_URL、SUPABASE_SECRET_KEY）");
  cached = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cached;
}
