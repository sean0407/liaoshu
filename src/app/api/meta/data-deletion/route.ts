import { appUrl } from "@/lib/app-url";
import { parseSignedRequest, requestDeletion } from "@/lib/meta/deletion";
import { adminDb } from "@/lib/db/client";

// Meta 資料刪除回呼：在 Meta 開發者後台「設定 → 基本資料 → 資料刪除」填
// https://<你的網域>/api/meta/data-deletion
// Meta 會以表單格式 POST signed_request；我們回傳查詢網址與確認碼。

export async function POST(request: Request) {
  // Threads 有自己的應用程式密鑰，也用同一個網址
  const secrets = [process.env.META_APP_SECRET, process.env.THREADS_APP_SECRET].filter((s) => s !== undefined && s !== "") as string[];
  if (secrets.length === 0) return Response.json({ error: "not configured" }, { status: 503 });

  let signed: string | null = null;
  try {
    const value = (await request.formData()).get("signed_request");
    signed = typeof value === "string" ? value : null;
  } catch {
    signed = null;
  }
  const parsed = signed ? (secrets.map((secret) => parseSignedRequest(signed, secret)).find((found) => found !== null) ?? null) : null;
  if (!parsed) return Response.json({ error: "invalid signed_request" }, { status: 400 });

  const code = await requestDeletion(adminDb(), parsed.user_id);
  return Response.json({ url: `${appUrl()}/data-deletion?code=${code}`, confirmation_code: code });
}
