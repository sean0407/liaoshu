import { after } from "next/server";
import { adminDb } from "@/lib/db/client";
import { processNow } from "@/lib/engine/continue";
import { ingestEvents } from "@/lib/engine/process";
import { verifySignature } from "@/lib/meta/webhook";
import { readBody } from "@/lib/read-body";
import { parseThreadsWebhook } from "@/lib/threads/webhook";

// Threads Webhook 端點：粉絲回覆貼文的事件。設定時的驗證請求和 Meta 的一樣。

export { GET } from "../meta/route";
export const maxDuration = 60;

export async function POST(request: Request) {
  // 文件沒寫簽章用的是 Threads 還是 Meta 的應用程式密鑰，兩個都是只有 Meta 和我們知道的，任一個對就收。
  const secrets = [process.env.THREADS_APP_SECRET, process.env.META_APP_SECRET].filter((s) => s !== undefined && s !== "") as string[];
  if (!process.env.THREADS_APP_SECRET) return new Response("Webhook is not configured", { status: 503 });

  const raw = await readBody(request, 1_000_000);
  if (raw === null) return new Response("Payload too large", { status: 413 });
  const signature = request.headers.get("x-hub-signature-256");
  if (!secrets.some((secret) => verifySignature(raw, signature, secret))) return new Response("Invalid signature", { status: 401 });

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  const db = adminDb();
  const ids = await ingestEvents(db, parseThreadsWebhook(body));
  if (ids.length > 0) after(() => processNow(db, ids));
  return new Response("EVENT_RECEIVED", { status: 200 });
}
