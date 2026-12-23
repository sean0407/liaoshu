"use server";

import { randomInt } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t } from "@/i18n/app";
import { ASK_MAX, makePage, rewriteText, WISH_MAX, type MadePage } from "@/lib/ai/page";
import { aiConfigured, type AiCaller, type AiFailure } from "@/lib/ai/claude";
import { requireContext } from "@/lib/auth";
import { adminDb } from "@/lib/db/client";
import { fillTemplate, TEMPLATE_LIMITS } from "@/lib/pages/template";
import { findText, listTexts } from "@/lib/pages/texts";
import { httpUrl, PAGE_KINDS, PAGE_LIMITS, pageContentSchema } from "@/lib/pages/types";
import { PAGE_AI_MONTHLY, REWRITE_AI_MONTHLY } from "@/lib/plans";
import { allow, limitKey } from "@/lib/rate-limit";
import { consumeUsage, releaseUsage, type UsageKind } from "@/lib/usage";

// 建立活動草稿（一句話交給 AI，或範本填空），以及請 AI 改一段文字。

const start = t.start;

/** 網址代碼：不用容易看錯的 0、1、l、o */
function newSlug(): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  return Array.from({ length: 10 }, () => alphabet[randomInt(alphabet.length)]).join("");
}

/** 網址代碼與狀態不開放客戶端指定，所以新增走伺服器連線，工作區固定用登入者自己的。 */
async function saveDraft(workspaceId: string, page: MadePage): Promise<string | null> {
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

type UseAi<T> = { ok: true; value: T } | { ok: false; reason: "quota" | AiFailure };

/** 先扣這個工作區的次數再呼叫 AI；AI 沒有給出結果時退回次數 */
async function withQuota<T>(workspaceId: string, kind: UsageKind, limit: number, run: (caller: AiCaller) => Promise<{ ok: true; value: T } | { ok: false; reason: AiFailure }>): Promise<UseAi<T>> {
  if (!aiConfigured()) return { ok: false, reason: "off" };
  const db = adminDb();
  const now = new Date();
  try {
    if (!(await consumeUsage(db, workspaceId, kind, limit, now))) return { ok: false, reason: "quota" };
    const answer = await run({ db, workspaceId }).catch((err: unknown) => {
      console.error("[ai]", err instanceof Error ? err.message : err);
      return { ok: false as const, reason: "busy" as const };
    });
    if (!answer.ok) await releaseUsage(db, workspaceId, kind, now);
    return answer;
  } catch (err) {
    console.error("[ai]", err instanceof Error ? err.message : err);
    return { ok: false, reason: "busy" };
  }
}

/** 看不懂的句子不算次數，所以另外限制每天試幾次，免得一直呼叫 AI */
const WISH_DAY_LIMIT = { window: 86_400, max: 30 };

/** fallback：AI 這次幫不上忙，畫面要帶客戶去用範本 */
export type CreateState = { id?: string; error?: string; fallback?: boolean };

const wishSchema = z.string().trim().min(4, start.errors.short).max(WISH_MAX, start.errors.long(WISH_MAX));

export async function makePageAction(wish: string): Promise<CreateState> {
  const parsed = wishSchema.safeParse(wish);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { workspace } = await requireContext();
  if (aiConfigured() && !(await allow(adminDb(), limitKey("wish", workspace.id), WISH_DAY_LIMIT).catch(() => false))) return { error: start.errors.tooMany, fallback: true };
  const now = new Date();
  const giveBack = () => releaseUsage(adminDb(), workspace.id, "page_ai", now).catch((err: unknown) => console.error("[ai]", err instanceof Error ? err.message : err));
  const answer = await withQuota(workspace.id, "page_ai", PAGE_AI_MONTHLY, (caller) => makePage(caller, { wish: parsed.data, organizer: workspace.name }));
  if (!answer.ok) {
    const { errors } = start;
    const error = answer.reason === "quota" ? errors.quota(PAGE_AI_MONTHLY) : answer.reason === "off" || answer.reason === "budget" ? errors[answer.reason] : errors.failed;
    return { error, fallback: true };
  }
  // 客戶沒有拿到活動就不算次數
  if (answer.value.status !== "ok") {
    await giveBack();
    return { error: start.errors[answer.value.status] };
  }
  const id = await saveDraft(workspace.id, answer.value.page);
  if (id) return { id };
  await giveBack();
  return { error: start.errors.save };
}

const templateSchema = z.object({ kind: z.enum(PAGE_KINDS), topic: z.string().trim().max(TEMPLATE_LIMITS.topic), gift: z.string().trim().max(TEMPLATE_LIMITS.gift), giftUrl: httpUrl.default("") });

export async function fromTemplateAction(input: z.input<typeof templateSchema>): Promise<CreateState> {
  const parsed = templateSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues.find((issue) => issue.path[0] === "giftUrl")?.message ?? start.errors.save };
  const { workspace } = await requireContext();
  const id = await saveDraft(workspace.id, fillTemplate(parsed.data.kind, parsed.data, workspace.name));
  return id ? { id } : { error: start.errors.save };
}

// 編輯到一半的內容可能還有沒填的欄位，所以只檢查形狀與長度，不要求每一格都填好。
const loose = z.string().max(PAGE_LIMITS.rules);
const rewriteSchema = z.object({
  key: z.string().max(60),
  ask: z.string().trim().min(1).max(ASK_MAX),
  page: z.object({
    title: loose,
    content: z.looseObject({
      kind: z.enum(PAGE_KINDS),
      organizer: loose,
      intro: loose,
      giftName: loose,
      thanks: loose,
      giftUrl: loose,
      rules: loose,
      questions: z.array(z.object({ prompt: loose, options: z.array(z.object({ label: loose })).max(PAGE_LIMITS.options) })).max(8),
      results: z.array(z.object({ title: loose, body: loose })).max(PAGE_LIMITS.results),
    }),
  }),
});

export type RewriteState = { text?: string; error?: string };

/** 只回傳改好的那一段，不存檔。客戶看過、按下「換上」並儲存才會生效。 */
export async function rewriteTextAction(input: { key: string; ask: string; page: { title: string; content: z.infer<typeof pageContentSchema> } }): Promise<RewriteState> {
  const errors = t.editor.askErrors;
  const parsed = rewriteSchema.safeParse(input);
  if (!parsed.success) return { error: input.ask?.trim() ? errors.failed : errors.empty };
  const page = parsed.data.page as unknown as typeof input.page;
  const text = findText(page, parsed.data.key);
  if (!text || text.url) return { error: errors.failed };
  // 畫面上每一格都有字數上限；超過就不是從編輯器送來的，不拿去花錢
  if (listTexts(page).some((item) => item.value.length > item.max)) return { error: errors.failed };
  const { workspace } = await requireContext();
  const answer = await withQuota(workspace.id, "rewrite_ai", REWRITE_AI_MONTHLY, (caller) => rewriteText(caller, { page, text, ask: parsed.data.ask }));
  if (answer.ok) return { text: answer.value };
  const { reason } = answer;
  return { error: reason === "quota" || reason === "off" || reason === "budget" ? errors[reason] : errors.failed };
}
