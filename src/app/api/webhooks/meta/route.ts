import { after } from "next/server";
import { processNow } from "@/lib/engine/continue";
import { ingestEvents } from "@/lib/engine/process";
import { readBody } from "@/lib/read-body";
import { parseWebhook, verifySignature } from "@/lib/meta/webhook";
import { adminDb } from "@/lib/db/client";

// Meta Webhook 端點：Instagram 與 Facebook 粉專的留言、私訊事件都送到這裡。
// 在 Meta 開發者後台把回呼網址設成 https://<你的網域>/api/webhooks/meta。

export const maxDuration = 60;

/** Meta 設定 Webhook 時的驗證請求 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const expected = process.env.META_WEBHOOK_VERIFY_TOKEN;
  if (expected && params.get("hub.mode") === "subscribe" && params.get("hub.verify_token") === expected) {
    return new Response(params.get("hub.challenge") ?? "", { status: 200 });
  }
  return new Response("Forbidden", { status: 403 });
}

export async function POST(request: Request) {
  const secret = process.env.META_APP_SECRET;
  if (!secret) return new Response("Webhook is not configured", { status: 503 });

  // 簽章要用收到的原始內容驗證，所以先讀文字再解析。
  const raw = await readBody(request, 2_000_000);
  if (raw === null) return new Response("Payload too large", { status: 413 });
  if (!verifySignature(raw, request.headers.get("x-hub-signature-256"), secret)) {
    return new Response("Invalid signature", { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  const db = adminDb();
  // 先把事件存下來就回 200（Meta 要求幾秒內回應）；實際處理放到回應之後。
  // 存不進去就回 500，讓 Meta 之後重送。
  const ids = await ingestEvents(db, parseWebhook(body));
  after(() => processNow(db, ids));
  return new Response("EVENT_RECEIVED", { status: 200 });
}
