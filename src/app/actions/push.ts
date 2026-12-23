"use server";

import { z } from "zod";
import { t } from "@/i18n/app";
import { hashToken } from "@/lib/accounts";
import { requireContext } from "@/lib/auth";
import { adminDb } from "@/lib/db/client";
import { sendPush, validTarget } from "@/lib/push";
import { allow, limitKey } from "@/lib/rate-limit";
import { sessionCookie } from "@/lib/session-cookie";
import { done, fail, type ActionState } from "./types";

const targetInput = z.object({ endpoint: z.string().max(1000), p256dh: z.string().max(120), auth: z.string().max(40) });
const text = t.push;

/** 這台裝置開始收通知。跟著登入狀態走：登出、改密碼或刪除帳號後就不再收到。 */
export async function savePushAction(input: unknown): Promise<ActionState> {
  const parsed = targetInput.safeParse(input);
  if (!parsed.success || !validTarget(parsed.data)) return fail(text.unsupported);
  const [ctx, session] = await Promise.all([requireContext(), sessionCookie.read()]);
  const { error } = await adminDb().rpc("save_push_device", {
    p_session: hashToken(session!),
    p_user: ctx.user.id,
    p_endpoint: parsed.data.endpoint,
    p_p256dh: parsed.data.p256dh,
    p_auth: parsed.data.auth,
  });
  return error ? fail(text.failed) : done(text.on);
}

export async function removePushAction(endpoint: string): Promise<ActionState> {
  const ctx = await requireContext();
  if (typeof endpoint !== "string") return fail(text.failed);
  const { error } = await adminDb().from("push_devices").delete().eq("endpoint", endpoint).eq("user_id", ctx.user.id);
  return error ? fail(text.failed) : done(text.off);
}

/** 傳一則測試通知到這台裝置 */
export async function testPushAction(endpoint: string): Promise<ActionState> {
  const ctx = await requireContext();
  if (typeof endpoint !== "string") return fail(text.failed);
  const db = adminDb();
  if (!(await allow(db, limitKey("push-test", ctx.user.id), { window: 3600, max: 10 }))) return fail(text.testLimit);
  const { data, error } = await db.from("push_devices").select("id, endpoint, p256dh, auth").eq("endpoint", endpoint).eq("user_id", ctx.user.id).maybeSingle();
  if (error || !data) return fail(text.failed);
  const result = await sendPush(data, { title: text.testTitle, body: text.testBody, tag: "test", url: "/app/inbox" }, `test:${ctx.user.id}`);
  if (result === "gone") await db.from("push_devices").delete().eq("id", data.id);
  return result === "sent" ? done(text.testSent) : fail(text.failed);
}
