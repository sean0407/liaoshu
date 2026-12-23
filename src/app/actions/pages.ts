"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t } from "@/i18n/app";
import { requireContext } from "@/lib/auth";
import { mailReady } from "@/lib/email/send";
import { withinLimit } from "@/lib/plans";
import { countOpenPages } from "@/lib/pages/lists";
import { findBlanks } from "@/lib/pages/texts";
import { PAGE_LIMITS, PAGE_LOCALES, pageContentSchema } from "@/lib/pages/types";
import { adminDb } from "@/lib/db/client";
import { done, fail, type ActionState } from "./types";

const uuid = z.string().uuid();
const text = t.editor;

const pageInput = z.object({
  id: uuid,
  title: z.string().trim().min(1, t.pageErrors.required(text.title)).max(PAGE_LIMITS.title, t.pageErrors.tooLong(text.title, PAGE_LIMITS.title)),
  locale: z.enum(PAGE_LOCALES),
  content: pageContentSchema,
  tags: z.array(z.string().trim().min(1).max(PAGE_LIMITS.tag, text.badTags)).max(10, text.badTags),
  /** 用哪個 LINE 官方帳號領取 */
  lineChannelId: uuid.nullable().optional(),
  endsAt: z
    .string()
    .nullable()
    .refine((v) => v === null || !Number.isNaN(Date.parse(v)), text.badDate)
    .transform((v) => (v ? new Date(v).toISOString() : null)),
});

export type PageInput = z.input<typeof pageInput>;

/** 資料庫擋下的修改（guard_activity_page）換成看得懂的說明 */
function guardMessage(message: string): string | null {
  const reasons = {
    kind_locked: text.kindLocked,
    already_drawn: text.drawnLocked,
    draw_incomplete: text.drawNeedsEnd,
    draw_ends_past: text.endsPast,
    draw_terms_locked: text.drawTermsLocked,
    draw_record_kept: text.drawKept,
    not_line_channel: text.wayGone,
    activity_pages_blocked_check: text.blocked,
  };
  return Object.entries(reasons).find(([code]) => message.includes(code))?.[1] ?? null;
}

function refresh() {
  revalidatePath("/app");
  revalidatePath("/app/pages");
}

export async function savePageAction(input: PageInput): Promise<ActionState> {
  const parsed = pageInput.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const { id, title, locale, content, endsAt } = parsed.data;
  const row = { title, locale, content, tags: [...new Set(parsed.data.tags)], ends_at: endsAt, line_channel_id: parsed.data.lineChannelId };
  const ctx = await requireContext();

  // 把已經截止的活動改成還沒截止，等於重新上線，一樣要看同時上線的上限。
  const atLimit = (endsAt === null || Date.parse(endsAt) > Date.now()) && !withinLimit(ctx.plan.livePages, await countOpenPages(ctx.db, ctx.workspace.id, id));
  if (atLimit) {
    const { data: ended } = await ctx.db.from("activity_pages").select("id").eq("id", id).eq("status", "live").lte("ends_at", new Date().toISOString()).maybeSingle();
    if (ended) return fail(t.limits.livePages(ctx.plan.name, ctx.plan.livePages!));
  }

  const query = ctx.db.from("activity_pages").update(row).eq("id", id);
  // 還有沒填的地方時不能存進上線中的活動。條件和更新放在同一次操作，剛好被別的分頁上線也擋得住。
  const blanks = findBlanks({ title, content });
  const { data, error } = await (blanks.length > 0 ? query.neq("status", "live") : query).select("status");
  if (error) return fail(guardMessage(error.message) ?? text.saveFailed);
  if (data.length === 0) {
    if (blanks.length === 0) return fail(text.notFound);
    const { data: page } = await ctx.db.from("activity_pages").select("id").eq("id", id).maybeSingle();
    return fail(page ? text.blanksLeft(blanks.map((b) => b.what).join("、")) : text.notFound);
  }
  refresh();
  return done(data[0].status === "live" ? text.savedLive : text.saved);
}

export async function setPageStatusAction(id: string, status: "live" | "paused"): Promise<ActionState> {
  if (!uuid.safeParse(id).success || !["live", "paused"].includes(status)) return fail(text.notFound);
  const ctx = await requireContext();
  let checked: string | null = null;
  if (status === "live") {
    if (!mailReady()) return fail(text.mailNotReady);
    const { data: page } = await ctx.db.from("activity_pages").select("title, content, updated_at, blocked_at").eq("id", id).maybeSingle();
    if (!page) return fail(text.notFound);
    const blanks = findBlanks({ title: page.title, content: pageContentSchema.parse(page.content) });
    if (blanks.length > 0) return fail(text.blanksLeft(blanks.map((b) => b.what).join("、")));
    if (page.blocked_at) return fail(text.blocked);
    checked = page.updated_at;
    if (!withinLimit(ctx.plan.livePages, await countOpenPages(ctx.db, ctx.workspace.id, id))) return fail(t.limits.livePages(ctx.plan.name, ctx.plan.livePages!));
  }
  // 條件和更新放在同一次操作：活動剛被刪除、截止時間剛過，都不會誤報成功。
  const update = adminDb().from("activity_pages").update({ status }).eq("id", id).eq("workspace_id", ctx.workspace.id);
  const { data, error } = await (
    // 沒有截止時間的抽獎永遠抽不了，所以不能上線。
    // 檢查完之後內容又被改過（例如另一個分頁剛存檔），就不上線。
    checked
      ? update.eq("updated_at", checked).or(`ends_at.gt.${new Date().toISOString()},and(ends_at.is.null,content->>kind.neq.draw)`)
      : update.neq("status", "draft")
  ).select("id");
  if (error) return fail(guardMessage(error.message) ?? text.statusFailed);
  if (data.length === 0) {
    const { data: page } = await ctx.db.from("activity_pages").select("ends_at, updated_at").eq("id", id).maybeSingle();
    if (!page) return fail(text.notFound);
    return fail(status === "paused" || page.updated_at !== checked ? text.statusFailed : page.ends_at ? text.endsPast : text.drawNeedsEnd);
  }
  refresh();
  return done(status === "live" ? text.published : text.paused);
}

export async function deletePageAction(id: string): Promise<ActionState> {
  if (!uuid.safeParse(id).success) return fail(text.notFound);
  const ctx = await requireContext();
  const { data, error } = await ctx.db.from("activity_pages").delete().eq("id", id).select("id");
  if (error) return fail(guardMessage(error.message) ?? text.statusFailed);
  if (data.length === 0) return fail(text.notFound);
  refresh();
  return done();
}

export async function deleteFanAction(id: string): Promise<ActionState> {
  if (!uuid.safeParse(id).success) return fail(t.fans.notFound);
  const ctx = await requireContext();
  const { data, error } = await adminDb().rpc("delete_person", { p_workspace: ctx.workspace.id, p_person: id });
  if (error) return fail(t.fans.deleteFailed);
  if (!data) return fail(t.fans.notFound);
  revalidatePath("/app");
  revalidatePath("/app/fans");
  return done();
}

const drawInput = z.object({ page: uuid, draw: uuid, after: uuid.nullable() });

/**
 * 抽獎。draw 由畫面產生，斷線重送同一個值不會多抽一次；
 * after 是畫面上最後一次抽獎的編號（還沒抽過是 null），別人剛抽過時會要求重新確認。
 */
export async function drawWinnersAction(input: z.input<typeof drawInput>): Promise<ActionState> {
  const errors = t.draw.errors;
  const parsed = drawInput.safeParse(input);
  if (!parsed.success) return fail(errors.not_found);
  const { page, draw, after } = parsed.data;
  const ctx = await requireContext();
  const { data, error } = await adminDb()
    // 產生的型別沒有標出這個參數可以是 null
    .rpc("draw_winners", { p_workspace: ctx.workspace.id, p_page: page, p_draw: draw, p_user: ctx.user.id, p_after: after as string })
    .single();
  if (error) {
    console.error("[pages] 抽獎失敗：", error.message);
    return fail(errors.failed);
  }
  revalidatePath(`/app/pages/${page}`);
  revalidatePath("/app/fans");
  return data.result === "drawn" ? done() : fail(errors[data.result as keyof typeof errors] ?? errors.failed);
}
