import { appUrl } from "@/lib/app-url";
import { adminDb } from "@/lib/db/client";
import { readUnsubscribeToken } from "@/lib/email/newsletter";

// 信箱軟體的「取消訂閱」按鈕會用 POST 直接送到這裡（RFC 8058）。不用登入，也不檢查來源。

export async function POST(request: Request) {
  const point = readUnsubscribeToken(new URL(request.url).searchParams.get("t") ?? "");
  if (!point) return new Response("Bad request", { status: 400 });
  const { error } = await adminDb().rpc("unsubscribe", { p_point: point });
  if (error) throw new Error(`無法退訂：${error.message}`);
  return new Response("Unsubscribed", { status: 200 });
}

/** 有些信箱會用瀏覽器打開這個網址：帶到有按鈕的頁面，不能一打開就退訂，掃毒軟體也會打開連結。 */
export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("t") ?? "";
  return Response.redirect(new URL(`/u/${encodeURIComponent(token)}`, appUrl()), 303);
}
