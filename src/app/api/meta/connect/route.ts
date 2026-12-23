import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/lib/app-url";
import { requireContext } from "@/lib/auth";
import { buildLoginUrl, metaConfigured } from "@/lib/meta/oauth";
import { writeState } from "@/lib/meta/state-cookie";
import { isOAuthPlatform } from "@/lib/platforms";

// 開始連結真實帳號：導到 Meta 的授權頁。

export async function GET(request: NextRequest) {
  const ctx = await requireContext();
  const asked = request.nextUrl.searchParams.get("platform");
  const platform = isOAuthPlatform(asked) ? asked : "instagram";
  if (!metaConfigured(platform)) return NextResponse.redirect(`${appUrl()}/app/channels?meta=not-configured`);
  const state = randomBytes(24).toString("hex");
  await writeState(platform, state, `${ctx.user.id}:${ctx.workspace.id}`);
  return NextResponse.redirect(buildLoginUrl(platform, state));
}
