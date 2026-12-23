import "server-only";
import { randomInt } from "node:crypto";
import { revalidatePath } from "next/cache";
import type { MadePage } from "@/lib/ai/page";
import { adminDb } from "@/lib/db/client";

/** 網址代碼：不用容易看錯的 0、1、l、o */
function newSlug(): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  return Array.from({ length: 10 }, () => alphabet[randomInt(alphabet.length)]).join("");
}

/** 網址代碼與狀態不開放客戶端指定，所以新增走伺服器連線，工作區固定用登入者自己的。 */
export async function saveDraft(workspaceId: string, page: MadePage): Promise<string | null> {
  const db = adminDb();
  // 只有一個連好的 LINE 官方帳號時直接用上，不用再去編輯器選。
  const { data: line } = await db.from("channels").select("id").eq("workspace_id", workspaceId).eq("platform", "line").eq("mode", "live").eq("status", "connected").limit(2);
  const { data, error } = await db
    .from("activity_pages")
    .insert({ line_channel_id: line?.length === 1 ? line[0].id : null, workspace_id: workspaceId, slug: newSlug(), title: page.title, locale: page.locale, ends_at: page.endsAt, content: page.content })
    .select("id")
    .single();
  if (error) {
    console.error("[pages] 草稿沒有存成功：", error.message);
    return null;
  }
  revalidatePath("/app");
  revalidatePath("/app/pages");
  revalidatePath("/app/pages/new"); // 剩下的次數
  return data.id;
}
