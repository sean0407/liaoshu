import "server-only";
import { PostgrestClient } from "@supabase/postgrest-js";
import type { Database } from "../database.types";
import { countSubrequest } from "../subrequests";
import { signToken, type TokenClaims } from "./token";

// 資料庫連線。走 HTTP（Neon Data API，本機是 PostgREST），每次請求帶一張短效憑證，
// 由憑證裡的角色決定權限：登入者受 RLS 限制，伺服器不受限制。

export type Db = PostgrestClient<Database>;

/** 憑證有效 5 分鐘，剩不到 1 分鐘就換新的 */
const TOKEN_SECONDS = 300;

export function connect(claims: TokenClaims): Db {
  const url = process.env.DATA_API_URL;
  if (!url) throw new Error("DATA_API_URL is not set");
  let token: Promise<string> | undefined;
  let renewAt = 0;
  return new PostgrestClient<Database>(url, {
    fetch: async (input, init) => {
      if (!token || Date.now() >= renewAt) {
        renewAt = Date.now() + (TOKEN_SECONDS - 60) * 1000;
        token = signToken(claims, TOKEN_SECONDS);
        // 簽失敗的不要留著，下一次重新簽。
        token.catch(() => (token = undefined));
      }
      const headers = new Headers(init?.headers);
      headers.set("Authorization", `Bearer ${await token}`);
      countSubrequest();
      return fetch(input, { ...init, headers, cache: "no-store" });
    },
  });
}

/** 以登入使用者身分連線，所有查詢都受 RLS 限制在自己的工作區 */
export const userDb = (userId: string): Db => connect({ role: "authenticated", sub: userId });

let server: Db | null = null;

/**
 * 伺服器專用、不受 RLS 限制的連線。只給 Webhook 處理、發送佇列、公開活動頁、登入與平台管理使用；
 * 每一次查詢都要自己帶上 workspace_id 或 channel_id 條件。
 */
export const adminDb = (): Db => (server ??= connect({ role: "service_role" }));
