import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isPageVisible } from "@/lib/pages/visible";
import { adminDb } from "@/lib/supabase/admin";

// 每個請求先更新登入狀態（換新即將過期的 token），並把沒登入的人擋在後台外面。
// 這裡只做快速的初步判斷；真正的權限檢查在 src/lib/auth.ts 與資料庫的 RLS。

/** 粉絲看的活動頁：不需要登入，只確認網址存在。查詢失敗時放行，由頁面自己顯示錯誤（頁面同樣不會給出草稿）。 */
async function publicPage(request: NextRequest, slug: string) {
  // 送出表單的 POST 由動作自己回報「活動已結束」，不在這裡擋。
  if (request.method !== "GET" && request.method !== "HEAD") return NextResponse.next();
  const visible = await isPageVisible(adminDb(), slug).catch((err: unknown) => {
    console.error("[proxy] 無法確認活動頁：", err instanceof Error ? err.message : err);
    return true;
  });
  return visible ? NextResponse.next() : NextResponse.rewrite(new URL("/_not-found", request.url), { status: 404 });
}

export async function proxy(request: NextRequest) {
  const activity = /^\/p\/([^/]+)/.exec(request.nextUrl.pathname);
  if (activity) return publicPage(request, activity[1]);

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        },
      },
    },
  );

  const { data } = await supabase.auth.getUser();
  const path = request.nextUrl.pathname;
  const needsLogin = path.startsWith("/app") || path.startsWith("/admin") || path.startsWith("/onboarding");

  if (!data.user && needsLogin) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  if (data.user && (path === "/login" || path === "/signup")) {
    const url = request.nextUrl.clone();
    url.pathname = "/app";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  // Webhook、排程、Meta 資料刪除回呼與靜態檔不需要登入狀態，略過以節省時間。
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/webhooks|api/cron|api/meta/data-deletion|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
