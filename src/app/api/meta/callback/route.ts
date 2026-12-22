import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { requireContext } from "@/lib/auth";
import { encryptSecret } from "@/lib/crypto";
import { exchangeCode, fetchUserId, listManagedPages, metaConfigured, subscribePage } from "@/lib/meta/oauth";
import { withinLimit } from "@/lib/plans";
import { adminDb } from "@/lib/supabase/admin";

// Facebook 授權完成後導回這裡：把使用者勾選的粉專與其 Instagram 專業帳號連進工作區。

function sameState(a: string | null, b: string | undefined): boolean {
  if (!a || !b) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function GET(request: Request) {
  const ctx = await requireContext();
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  const back = (result: string, extra: Record<string, string> = {}) => {
    const url = new URL(`${appUrl}/app/channels`);
    url.searchParams.set("meta", result);
    for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
    return NextResponse.redirect(url);
  };
  if (!metaConfigured()) return back("not-configured");

  const params = new URL(request.url).searchParams;
  const jar = await cookies();
  const expected = jar.get("meta_oauth_state")?.value;
  jar.delete({ name: "meta_oauth_state", path: "/api/meta" });
  if (!sameState(params.get("state"), expected)) return back("state-mismatch");
  const code = params.get("code");
  if (!code) return back("cancelled");

  const userToken = await exchangeCode(code);
  if (!userToken) return back("token-failed");
  // 記下是誰授權的：他之後在 Facebook 要求刪除資料時，才找得到要刪哪些帳號。
  const grantedBy = await fetchUserId(userToken);
  if (!grantedBy) return back("token-failed");
  const pages = await listManagedPages(userToken);
  if (pages.length === 0) return back("no-pages");

  const db = adminDb();
  const countLive = async (): Promise<number | null> => {
    const { count, error } = await db
      .from("channels")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", ctx.workspace.id)
      .eq("mode", "live");
    return error ? null : count;
  };
  // 數不出目前用了幾個帳號時不連結任何新帳號，避免超過方案上限。
  const existing = await countLive();
  if (existing === null) return back("failed");
  let used = existing;
  let connected = 0;
  let failed = 0;
  let skippedLimit = 0;
  let skippedTaken = 0;

  for (const page of pages) {
    const targets = [
      { platform: "facebook" as const, externalId: page.id, name: page.name, username: null, avatar: page.pictureUrl },
      ...(page.instagram
        ? [
            {
              platform: "instagram" as const,
              externalId: page.instagram.id,
              name: page.instagram.name ?? page.instagram.username ?? page.name,
              username: page.instagram.username,
              avatar: page.instagram.pictureUrl,
            },
          ]
        : []),
    ];
    let subscribed = false;

    for (const target of targets) {
      const { data: current } = await db
        .from("channels")
        .select("id, workspace_id")
        .eq("platform", target.platform)
        .eq("external_id", target.externalId)
        .maybeSingle();
      if (current && current.workspace_id !== ctx.workspace.id) {
        skippedTaken += 1;
        continue;
      }
      if (!current && !withinLimit(ctx.plan.channels, used)) {
        skippedLimit += 1;
        continue;
      }

      // 順序：先確定帳號列存在 → 存權杖 → 訂閱事件 → 最後才標成「已連結」。
      // 中間任何一步失敗，帳號都不會是「已連結但沒有權杖」的狀態。
      let channelId: string;
      if (current) {
        channelId = current.id;
      } else {
        const { data: created, error } = await db
          .from("channels")
          .insert({
            workspace_id: ctx.workspace.id,
            platform: target.platform,
            mode: "live",
            external_id: target.externalId,
            name: target.name,
            username: target.username,
            avatar_url: target.avatar,
            // 全部步驟完成前先標成未完成，事件與送出都會略過它。
            status: "error",
            status_detail: "連結尚未完成，請重新連結這個帳號",
          })
          .select("id")
          .single();
        if (error || !created) {
          failed += 1;
          continue;
        }
        channelId = created.id;
        // 新增後再數一次：同時有兩次授權在跑時，超過上限的那個撤回。
        const after = await countLive();
        if (after === null || !withinLimit(ctx.plan.channels, after - 1)) {
          await db.from("channels").delete().eq("id", channelId);
          if (after === null) failed += 1;
          else skippedLimit += 1;
          continue;
        }
        used += 1;
      }
      // 新帳號沒完成時撤回；撤回失敗的話它會留在列表上顯示「連結尚未完成」，商家可以移除或重新連結。
      const abandon = async () => {
        if (current) return;
        const { error } = await db.from("channels").delete().eq("id", channelId);
        if (!error) used -= 1;
      };

      const { error: secretError } = await db.from("channel_secrets").upsert({
        channel_id: channelId,
        access_token_enc: encryptSecret(page.accessToken),
        meta: { page_id: page.id },
        updated_at: new Date().toISOString(),
      });
      // 記下這位使用者授權過這個帳號：他之後要求刪除資料時找得到。
      const { error: grantError } = secretError
        ? { error: null }
        : await db
            .from("channel_grants")
            .upsert({ channel_id: channelId, fb_user_id: grantedBy, granted_at: new Date().toISOString() });
      if (secretError || grantError) {
        // 既有帳號保留原本的權杖與狀態，只回報這次沒成功。
        await abandon();
        failed += 1;
        continue;
      }

      if (!subscribed) {
        const result = await subscribePage(page.id, page.accessToken);
        subscribed = result.ok;
        if (!result.ok) {
          await db
            .from("channels")
            .update({ status: "error", status_detail: `無法訂閱事件通知：${result.error.message}`.slice(0, 300) })
            .eq("id", channelId);
          failed += 1;
          continue;
        }
      }

      const { error: updateError } = await db
        .from("channels")
        .update({ name: target.name, username: target.username, avatar_url: target.avatar, status: "connected", status_detail: null })
        .eq("id", channelId);
      if (updateError) {
        failed += 1;
        continue;
      }
      connected += 1;
    }
  }

  return back("connected", {
    connected: String(connected),
    limit: String(skippedLimit),
    taken: String(skippedTaken),
    failed: String(failed),
  });
}
