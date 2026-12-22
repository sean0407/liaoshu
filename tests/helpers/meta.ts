import { randomUUID } from "node:crypto";
import { vi } from "vitest";
import { encryptSecret } from "@/lib/crypto";
import { admin } from "./db";

// 假的 Meta：攔下送往 graph.facebook.com 的要求，其他（資料庫）照常連線。

export type MetaCall = { method: string; path: string; query: Record<string, string>; body: Record<string, unknown> | null };
export type MetaAnswer = (call: MetaCall) => { status?: number; json: unknown } | "offline" | undefined;

const realFetch = globalThis.fetch;

/** 沒有特別指定時一律回成功。測試結束要呼叫 vi.unstubAllGlobals()。 */
export function fakeMeta(answer: MetaAnswer = () => undefined) {
  const calls: MetaCall[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.hostname !== "graph.facebook.com") return realFetch(input, init);
    const call = { method: init?.method ?? "GET", path: url.pathname.replace(/^\/v[\d.]+/, ""), query: Object.fromEntries(url.searchParams), body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(call);
    const result = answer(call);
    if (result === "offline") throw new TypeError("fetch failed");
    return Response.json(result?.json ?? { id: `r_${randomUUID()}`, message_id: `m_${randomUUID()}` }, { status: result?.status ?? 200 });
  });
  return calls;
}

export const metaError = (code: number, message = "壞了") => ({ status: 400, json: { error: { code, message } } });

/** 已連結的真實帳號 */
export async function liveChannel(workspaceId: string, platform: "instagram" | "facebook" = "instagram") {
  const { data, error } = await admin
    .from("channels")
    .insert({ workspace_id: workspaceId, platform, mode: "live", external_id: `${platform}_${randomUUID()}`, name: "正式帳號" })
    .select("*")
    .single();
  if (error) throw error;
  await admin.from("channel_secrets").insert({ channel_id: data.id, access_token_enc: encryptSecret("token") });
  return data;
}
