import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/lib/app-url";
import { requireContext } from "@/lib/auth";
import { adminDb } from "@/lib/db/client";
import { connectAccounts, type ConnectResult } from "@/lib/meta/connect";
import { metaConfigured } from "@/lib/meta/oauth";
import { takeState } from "@/lib/meta/state-cookie";
import { withSubrequests } from "@/lib/subrequests";

// Meta 授權完成後導回這裡：把商家選的帳號連進工作區，再帶著結果回到社群帳號頁。

export async function GET(request: NextRequest) {
  return withSubrequests(async () => {
    const ctx = await requireContext();
    const back = (result: ConnectResult | { result: "not-configured" | "state-mismatch" | "cancelled" }) => {
      const url = new URL(`${appUrl()}/app/channels`);
      const { result: meta, ...counts } = result;
      for (const [key, value] of Object.entries({ meta, ...counts })) url.searchParams.set(key, String(value));
      return NextResponse.redirect(url);
    };
    const params = request.nextUrl.searchParams;
    const platform = await takeState(params.get("state"), `${ctx.user.id}:${ctx.workspace.id}`);
    if (!platform) return back({ result: "state-mismatch" });
    if (!metaConfigured(platform)) return back({ result: "not-configured" });
    const code = params.get("code");
    if (!code) return back({ result: "cancelled" });
    return back(await connectAccounts(adminDb(), { id: ctx.workspace.id, channels: ctx.plan.channels }, platform, code));
  });
}
