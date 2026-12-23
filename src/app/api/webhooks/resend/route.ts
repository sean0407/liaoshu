import { adminDb } from "@/lib/db/client";
import { handleMailEvent, readMailEvent, verifyMailWebhook } from "@/lib/email/events";
import { readBody } from "@/lib/read-body";
import { withSubrequests } from "@/lib/subrequests";

// 寄信服務回報退信與檢舉。在 Resend 後台把 Webhook 設成這個網址，勾選 email.bounced、email.complained、email.suppressed。

export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return new Response("Webhook is not configured", { status: 503 });
  const raw = await readBody(request, 200_000);
  if (raw === null) return new Response("Payload too large", { status: 413 });
  if (!verifyMailWebhook(raw, request.headers, secret)) return new Response("Invalid signature", { status: 401 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  const event = readMailEvent(body);
  // 處理失敗會回 500，寄信服務之後會重送
  if (event) await withSubrequests(() => handleMailEvent(adminDb(), event));
  return new Response("OK", { status: 200 });
}
