"use server";

import { z } from "zod";
import { requireContext } from "@/lib/auth";
import { ingestAndProcess } from "@/lib/engine/process";
import { decodePayload } from "@/lib/flow/types";
import { parseSimulated, simulateComment, simulateMessage, simulatePostback, type SimUser } from "@/lib/sim";
import { SIM_USERS } from "@/lib/sim-users";
import { adminDb } from "@/lib/db/client";
import { MESSAGE_COLUMNS, toThreadMessage, type ThreadMessage } from "@/lib/thread";

// 模擬器：以假粉絲的身分留言、傳訊、點按鈕。事件格式與 Meta 的 Webhook 相同，
// 走的是和正式環境同一套處理流程，只是最後不會真的打 Meta API。

export type SimThread = {
  contact: { id: string; isFollower: boolean | null; needsHuman: boolean; draft: string | null; tags: string[]; email: string | null; phone: string | null } | null;
  messages: ThreadMessage[];
  note: string | null;
};

const base = z.object({ channelId: z.string().uuid(), userId: z.enum([SIM_USERS[0].id, SIM_USERS[1].id]) });

async function resolve(channelId: string, userId: string) {
  const ctx = await requireContext();
  // 用登入者身分查詢，確認是自己工作區的模擬帳號。
  const { data: channel } = await ctx.db
    .from("channels")
    .select("id, platform, external_id, mode")
    .eq("id", channelId)
    .eq("mode", "simulated")
    .maybeSingle();
  const user: SimUser | undefined = SIM_USERS.find((u) => u.id === userId);
  if (!channel || !user) throw new Error("找不到模擬帳號。");
  return { ctx, channel, user };
}

async function loadThread(channelId: string, userId: string, note: string | null = null): Promise<SimThread> {
  const ctx = await requireContext();
  const { data: contact } = await ctx.db
    .from("contacts")
    .select("id, is_follower, needs_human, tags, email, phone, ai_drafts (body)")
    .eq("channel_id", channelId)
    .eq("external_user_id", userId)
    .maybeSingle();
  if (!contact) return { contact: null, messages: [], note };

  const { data: rows } = await ctx.db
    .from("messages")
    .select(MESSAGE_COLUMNS)
    .eq("contact_id", contact.id)
    .order("created_at", { ascending: true })
    .limit(200);

  const messages = (rows ?? []).map(toThreadMessage);
  return {
    contact: {
      id: contact.id,
      isFollower: contact.is_follower,
      needsHuman: contact.needs_human,
      draft: contact.ai_drafts?.body ?? null,
      tags: contact.tags,
      email: contact.email,
      phone: contact.phone,
    },
    messages,
    note,
  };
}

function describe(outcomes: { status: string; reason?: string }[]): string | null {
  const first = outcomes[0];
  if (!first) return "這個事件已經處理過了。";
  if (first.status === "ignored") return `沒有觸發任何回覆：${first.reason ?? "沒有符合的規則"}`;
  if (first.status === "failed") return `處理失敗：${first.reason ?? "未知原因"}`;
  return null;
}

export async function simLoadAction(channelId: string, userId: string): Promise<SimThread> {
  const parsed = base.parse({ channelId, userId });
  await resolve(parsed.channelId, parsed.userId);
  return loadThread(parsed.channelId, parsed.userId);
}

export async function simCommentAction(channelId: string, userId: string, postId: string, text: string): Promise<SimThread> {
  const parsed = base.extend({ postId: z.string().trim().min(1).max(100), text: z.string().trim().min(1).max(500) }).parse({
    channelId,
    userId,
    postId,
    text,
  });
  const { channel, user } = await resolve(parsed.channelId, parsed.userId);
  const outcomes = await ingestAndProcess(
    adminDb(),
    parseSimulated(channel, simulateComment(channel, user, { postId: parsed.postId, text: parsed.text })),
  );
  return loadThread(parsed.channelId, parsed.userId, describe(outcomes));
}

export async function simMessageAction(
  channelId: string,
  userId: string,
  text: string,
  quickReplyPayload?: string,
): Promise<SimThread> {
  const parsed = base.extend({ text: z.string().trim().min(1).max(500) }).parse({ channelId, userId, text });
  const { channel, user } = await resolve(parsed.channelId, parsed.userId);
  const payload = decodePayload(quickReplyPayload) ? quickReplyPayload : undefined;
  const outcomes = await ingestAndProcess(
    adminDb(),
    parseSimulated(channel, simulateMessage(channel, user, { text: parsed.text, quickReplyPayload: payload })),
  );
  return loadThread(parsed.channelId, parsed.userId, describe(outcomes));
}

export async function simPostbackAction(channelId: string, userId: string, title: string, payload: string): Promise<SimThread> {
  const parsed = base.extend({ title: z.string().max(40), payload: z.string().max(200) }).parse({ channelId, userId, title, payload });
  const { channel, user } = await resolve(parsed.channelId, parsed.userId);
  const outcomes = await ingestAndProcess(
    adminDb(),
    parseSimulated(channel, simulatePostback(channel, user, { title: parsed.title, payload: parsed.payload })),
  );
  return loadThread(parsed.channelId, parsed.userId, describe(outcomes));
}

/** 切換假粉絲是否已追蹤帳號（測試「追蹤後領取」流程用） */
export async function simSetFollowerAction(channelId: string, userId: string, isFollower: boolean): Promise<SimThread> {
  const parsed = base.parse({ channelId, userId });
  const { ctx, channel } = await resolve(parsed.channelId, parsed.userId);
  await adminDb()
    .from("contacts")
    .upsert(
      { workspace_id: ctx.workspace.id, channel_id: channel.id, external_user_id: parsed.userId, is_follower: isFollower },
      { onConflict: "channel_id,external_user_id" },
    );
  return loadThread(parsed.channelId, parsed.userId);
}

/** 清掉這位假粉絲的所有紀錄，重新測試 */
export async function simResetAction(channelId: string, userId: string): Promise<SimThread> {
  const parsed = base.parse({ channelId, userId });
  const { ctx, channel } = await resolve(parsed.channelId, parsed.userId);
  await adminDb()
    .from("contacts")
    .delete()
    .eq("workspace_id", ctx.workspace.id)
    .eq("channel_id", channel.id)
    .eq("external_user_id", parsed.userId);
  return loadThread(parsed.channelId, parsed.userId, "已清除這位粉絲的紀錄。");
}
