"use server";

import { adminDb } from "@/lib/db/client";
import { readUnsubscribeToken } from "@/lib/email/newsletter";

/** 任何人都能呼叫，連結裡的簽章就是憑證 */
export async function unsubscribeAction(token: string): Promise<{ ok: boolean }> {
  const point = typeof token === "string" ? readUnsubscribeToken(token) : null;
  if (!point) return { ok: false };
  const { error } = await adminDb().rpc("unsubscribe", { p_point: point });
  if (error) console.error("[unsubscribe] 退訂失敗：", error.message);
  return { ok: !error };
}
