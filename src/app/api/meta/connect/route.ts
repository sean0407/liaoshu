import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { requireContext } from "@/lib/auth";
import { buildLoginUrl, metaConfigured } from "@/lib/meta/oauth";

// 開始連結真實帳號：導到 Facebook 授權頁。

export async function GET() {
  await requireContext();
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  if (!metaConfigured()) return NextResponse.redirect(`${appUrl}/app/channels?meta=not-configured`);

  // state 用來確認導回來的是同一個瀏覽器發起的授權，防止別人把他的帳號塞進你的工作區。
  const state = randomBytes(24).toString("hex");
  const jar = await cookies();
  jar.set("meta_oauth_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: appUrl.startsWith("https://"),
    path: "/api/meta",
    maxAge: 600,
  });
  return NextResponse.redirect(buildLoginUrl(state));
}
