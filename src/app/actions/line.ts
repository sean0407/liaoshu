"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t } from "@/i18n/app";
import { requireContext } from "@/lib/auth";
import { adminDb } from "@/lib/db/client";
import { checkLine, connectLine, type LineResult } from "@/lib/line/connect";
import { allow, limitKey } from "@/lib/rate-limit";

const busy: LineResult = { ok: false, problem: t.line.problems.busy };

/** 每次檢查都會向 LINE 查好幾次，限制次數避免被拿來亂試代碼 */
const allowed = (workspaceId: string) => allow(adminDb(), limitKey("line-connect", workspaceId), { window: 3600, max: 20 });

export async function connectLineAction(channelId: string, secret: string): Promise<LineResult> {
  const ctx = await requireContext();
  const parsed = z.object({ channelId: z.string().max(200), secret: z.string().max(400) }).safeParse({ channelId, secret });
  if (!parsed.success) return { ok: false, problem: t.line.problems.missing };
  if (!(await allowed(ctx.workspace.id))) return busy;
  const result = await connectLine(adminDb(), { id: ctx.workspace.id, channels: ctx.plan.channels }, { channelId: parsed.data.channelId.trim(), secret: parsed.data.secret.trim() });
  revalidatePath("/app", "layout");
  return result;
}

export async function checkLineAction(id: string, replace: string | null): Promise<LineResult> {
  const ctx = await requireContext();
  if (!z.string().uuid().safeParse(id).success) return { ok: false, problem: t.line.problems.notFound };
  if (!(await allowed(ctx.workspace.id))) return busy;
  const result = await checkLine(adminDb(), ctx.workspace.id, id, typeof replace === "string" ? replace : null);
  revalidatePath("/app", "layout");
  return result;
}
