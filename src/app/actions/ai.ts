"use server";

import { z } from "zod";
import { t } from "@/i18n/app";
import { aiConfigured } from "@/lib/ai/claude";
import { asksForHuman } from "@/lib/ai/guard";
import { factsOf, generateAiReply, replyCheck } from "@/lib/ai/reply";
import { requireContext } from "@/lib/auth";
import { adminDb } from "@/lib/db/client";
import { matchKeywords } from "@/lib/engine/match";
import { SIMULATED_AI_MONTHLY } from "@/lib/plans";
import { consumeUsage, releaseUsage } from "@/lib/usage";

/** auto：找得到答案；其他三種都不會自動送出；closing：只是道謝，不用回 */
export type TryVerdict = "auto" | "unsure" | "sensitive" | "human" | "closing";
export type TryResult = { answer: string; verdict: TryVerdict } | { error: string };

const text = t.ai.try;
const input = z.object({
  channelId: z.uuid(),
  question: z.string().trim().min(1).max(300),
  persona: z.string().max(2000),
  knowledge: z.string().max(20_000),
  handoff: z.array(z.string().max(50)).max(20),
});

/** 用畫面上還沒存的設定問一句，看 AI 會怎麼回。和真的私訊用同一套把關，但不會傳給任何人。 */
export async function tryAiAction(raw: z.input<typeof input>): Promise<TryResult> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { error: text.failed };
  const { channelId, question, persona, knowledge, handoff } = parsed.data;
  const { db, workspace } = await requireContext();
  // 用登入者的連線讀：不是自己的帳號就讀不到
  const { data: channel } = await db.from("channels").select("name").eq("id", channelId).eq("workspace_id", workspace.id).maybeSingle();
  if (!channel) return { error: text.failed };
  if (asksForHuman(question) || matchKeywords("contains_any", handoff, question)) return { answer: "", verdict: "human" };
  if (!aiConfigured()) return { error: text.off };

  const { data: answers } = await db.from("ai_answers").select("question, answer").eq("channel_id", channelId).order("created_at", { ascending: false }).limit(50);
  const admin = adminDb();
  const now = new Date();
  // 和模擬帳號共用每月的試用次數，不佔方案額度
  let taken = false;
  const giveBack = async () => {
    if (taken) await releaseUsage(admin, workspace.id, "ai_simulated", now).catch((err: unknown) => console.error("[ai]", err instanceof Error ? err.message : err));
  };
  try {
    taken = await consumeUsage(admin, workspace.id, "ai_simulated", SIMULATED_AI_MONTHLY, now);
    if (!taken) return { error: text.usedUp(SIMULATED_AI_MONTHLY) };
    const asked = { channelName: channel.name, persona, knowledge, answers: answers ?? [], history: [{ role: "user" as const, text: question }] };
    const reply = await generateAiReply({ db: admin, workspaceId: workspace.id, channelId, simulated: true }, asked);
    if (!reply.ok) {
      await giveBack();
      return { error: reply.reason === "off" || reply.reason === "budget" ? text.off : text.failed };
    }
    if (reply.value.handoff) return { answer: "", verdict: "human" };
    const { topic, sure } = replyCheck(reply.value, [question], factsOf(asked));
    if (reply.value.topic === "closing" && !topic) return { answer: "", verdict: "closing" };
    return { answer: reply.value.text, verdict: topic ? "sensitive" : sure ? "auto" : "unsure" };
  } catch (err) {
    console.error("[ai]", err instanceof Error ? err.message : err);
    await giveBack();
    return { error: text.failed };
  }
}
