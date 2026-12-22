import { after } from "next/server";
import { adminDb } from "@/lib/db/client";
import { processNow } from "@/lib/engine/continue";
import { ingestEvents } from "@/lib/engine/process";
import { lineCredentials } from "@/lib/line/credentials";
import { readBody } from "@/lib/read-body";
import { parseLineWebhook, readDestination, verifyLineSignature } from "@/lib/line/webhook";

// LINE Webhook 端點：所有客戶的官方帳號都送到這裡，連結帳號時由我們向 LINE 設定好網址。

export const maxDuration = 60;

/** LINE 一次最多送 100 個事件，正常不會超過這個大小 */
const MAX_BYTES = 1_000_000;

const refused = () => new Response("Invalid signature", { status: 401 });

export async function POST(request: Request) {
  const raw = await readBody(request, MAX_BYTES);
  if (raw === null) return new Response("Payload too large", { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  // 在簽章驗證通過之前，內容只用來找是哪個帳號的密鑰。找不到帳號和簽章不對回一樣的結果。
  const destination = readDestination(body);
  const signature = request.headers.get("x-line-signature");
  if (!destination || !signature) return refused();
  const db = adminDb();
  const { data, error } = await db.from("channels").select("channel_secrets (access_token_enc, meta)").eq("platform", "line").eq("external_id", destination).maybeSingle();
  if (error) throw new Error(`無法讀取帳號：${error.message}`);
  const secret = [data?.channel_secrets ?? []].flat()[0];
  const credentials = secret && lineCredentials(secret);
  if (!credentials || !verifyLineSignature(raw, signature, credentials.secret)) return refused();

  // 後台按「驗證」時 events 是空的，照樣回 200。
  const ids = await ingestEvents(db, parseLineWebhook(body));
  if (ids.length > 0) after(() => processNow(db, ids));
  return new Response("OK", { status: 200 });
}
