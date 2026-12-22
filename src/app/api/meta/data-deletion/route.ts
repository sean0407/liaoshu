import { parseSignedRequest, requestDeletion } from "@/lib/meta/deletion";
import { adminDb } from "@/lib/supabase/admin";

// Meta 資料刪除回呼：在 Meta 開發者後台「設定 → 基本資料 → 資料刪除」填
// https://<你的網域>/api/meta/data-deletion
// Meta 會以表單格式 POST signed_request；我們回傳查詢網址與確認碼。

export async function POST(request: Request) {
  const secret = process.env.META_APP_SECRET;
  if (!secret) return Response.json({ error: "not configured" }, { status: 503 });

  let signed: string | null = null;
  try {
    const value = (await request.formData()).get("signed_request");
    signed = typeof value === "string" ? value : null;
  } catch {
    signed = null;
  }
  const parsed = signed ? parseSignedRequest(signed, secret) : null;
  if (!parsed) return Response.json({ error: "invalid signed_request" }, { status: 400 });

  const code = await requestDeletion(adminDb(), parsed.user_id);
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin;
  return Response.json({ url: `${appUrl}/data-deletion?code=${code}`, confirmation_code: code });
}
