"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t } from "@/i18n/app";
import { requireContext } from "@/lib/auth";
import { LINE_BROADCAST_BATCH } from "@/lib/broadcast/send";
import { BROADCAST_MAX, broadcastButton, quotaLeft, type LineQuota } from "@/lib/broadcast/types";
import type { Db } from "@/lib/db/client";
import { adminDb } from "@/lib/db/client";
import { broadcastNow } from "@/lib/engine/continue";
import { fetchLineQuota } from "@/lib/line/client";
import { lineCredentials } from "@/lib/line/credentials";

const text = t.broadcasts;

const audienceInput = z.object({ channelId: z.string().uuid(), tag: z.string().trim().max(200) });
export type AudienceInput = z.infer<typeof audienceInput>;
/** quota：undefined 是讀不到 */
export type Audience = { count: number; quota?: LineQuota } | { error: string };

/** 用登入者的身分查，看不到別的工作區的帳號與粉絲 */
async function ownLine(db: Db, workspaceId: string, channelId: string) {
  const { data } = await db.from("channels").select("id, mode").eq("id", channelId).eq("workspace_id", workspaceId).eq("platform", "line").eq("status", "connected").maybeSingle();
  return data;
}

async function readQuota(channel: { id: string; mode: string }): Promise<LineQuota | undefined> {
  if (channel.mode === "simulated") return { limit: null, used: 0 };
  const { data } = await adminDb().from("channel_secrets").select("access_token_enc, meta").eq("channel_id", channel.id).maybeSingle();
  const credentials = data && lineCredentials(data);
  return (credentials && (await fetchLineQuota(credentials))) ?? undefined;
}

/** 送出前先看：會傳給幾位、這個月的 LINE 額度夠不夠 */
export async function audienceAction(input: AudienceInput): Promise<Audience> {
  const parsed = audienceInput.safeParse(input);
  if (!parsed.success) return { error: text.errors.count };
  const { channelId, tag } = parsed.data;
  const { db, workspace } = await requireContext();
  const channel = await ownLine(db, workspace.id, channelId);
  if (!channel) return { error: text.errors.channel };
  const [audience, quota] = await Promise.all([
    // 不用 head：參數會放進網址，null 會變成文字「null」
    db.rpc("broadcast_audience", { p_workspace: workspace.id, p_kind: "line", p_channel: channelId, p_tag: (tag || null) as string }, { count: "exact" }).limit(1),
    readQuota(channel),
  ]);
  if (audience.error) return { error: text.errors.count };
  return { count: audience.count ?? 0, quota };
}

const sendInput = audienceInput.extend({
  /** 由畫面產生，斷線後再按一次不會多送 */
  id: z.string().uuid(),
  body: z.string().trim().min(1, text.errors.text).max(BROADCAST_MAX.text),
  button: broadcastButton.nullable(),
  /** 商家確認時看到的人數。實際人數比這個多就要重新確認。 */
  expected: z.number().int().min(1),
});

export async function sendBroadcastAction(input: z.input<typeof sendInput>): Promise<{ ok: true } | { error: string; recount?: boolean }> {
  const parsed = sendInput.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].path[0] === "button" ? text.errors.button : text.errors.text };
  const { id, channelId, tag, body, button, expected } = parsed.data;
  const { db, workspace, user } = await requireContext();
  const channel = await ownLine(db, workspace.id, channelId);
  if (!channel) return { error: text.errors.channel };
  const quota = await readQuota(channel);
  const left = quota ? quotaLeft(quota) : null;

  const admin = adminDb();
  // 額度不夠時 LINE 會整批退回，先擋下來。同一次送出重按時已經建立了，不再檢查。
  const { data: existing } = await admin.from("broadcasts").select("id").eq("id", id).eq("workspace_id", workspace.id).maybeSingle();
  if (!existing && left !== null && left < expected) return { error: text.quotaShort(left), recount: true };

  const { data, error } = await admin
    .rpc("create_broadcast", {
      p_id: id,
      p_workspace: workspace.id,
      p_user: user.id,
      p_kind: "line",
      p_channel: channelId,
      p_tag: (tag || null) as string,
      p_subject: null as unknown as string,
      p_body: body,
      p_button: button,
      p_expected: expected,
      p_batch: LINE_BROADCAST_BATCH,
    })
    .single();
  if (error) {
    console.error("[broadcast] 無法建立：", error.message);
    return { error: text.errors.failed };
  }
  if (data.result === "changed") return { error: text.errors.changed(data.total), recount: true };
  if (data.result === "empty") return { error: text.errors.empty, recount: true };
  if (data.result === "channel") return { error: text.errors.channel };
  after(() => broadcastNow(admin));
  revalidatePath("/app/broadcasts");
  return { ok: true };
}
