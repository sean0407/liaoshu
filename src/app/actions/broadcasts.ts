"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { t } from "@/i18n/app";
import { requireContext, type AppContext } from "@/lib/auth";
import { batchSize } from "@/lib/broadcast/send";
import { BROADCAST_MAX, broadcastButton, quotaLeft, type LineQuota } from "@/lib/broadcast/types";
import type { Db } from "@/lib/db/client";
import { adminDb } from "@/lib/db/client";
import { newsletterFor } from "@/lib/email/newsletter";
import { newsletterReady, sendEmail } from "@/lib/email/send";
import { broadcastNow } from "@/lib/engine/continue";
import { fetchLineQuota } from "@/lib/line/client";
import { lineCredentials } from "@/lib/line/credentials";
import { getPlan, monthStartIso } from "@/lib/plans";
import { allow, limitKey } from "@/lib/rate-limit";

const text = t.broadcasts;
const TEST_LIMIT = { window: 24 * 3600, max: 20 };

/** channelId 是空的代表用 Email */
const audienceInput = z.object({ channelId: z.string().uuid().nullable(), tag: z.string().trim().max(200) });
export type AudienceInput = z.infer<typeof audienceInput>;
/** quota：undefined 是讀不到 */
export type Audience = { count: number; quota?: LineQuota } | { error: string };

/** 用登入者的身分查，看不到別的工作區的帳號與粉絲 */
async function ownLine(db: Db, workspaceId: string, channelId: string) {
  const { data } = await db.from("channels").select("id, mode").eq("id", channelId).eq("workspace_id", workspaceId).eq("platform", "line").eq("status", "connected").maybeSingle();
  return data;
}

async function readLineQuota(channel: { id: string; mode: string }): Promise<LineQuota | undefined> {
  if (channel.mode === "simulated") return { limit: null, used: 0 };
  const { data } = await adminDb().from("channel_secrets").select("access_token_enc, meta").eq("channel_id", channel.id).maybeSingle();
  const credentials = data && lineCredentials(data);
  return (credentials && (await fetchLineQuota(credentials))) ?? undefined;
}

/** 這個月的電子報額度。同一個算法在資料庫建立時會再檢查一次。 */
async function readEmailQuota({ db, workspace }: Pick<AppContext, "db" | "workspace">): Promise<LineQuota | undefined> {
  const { data, error } = await db.rpc("monthly_emails", { p_workspace: workspace.id, p_since: monthStartIso() });
  return error ? undefined : { limit: getPlan(workspace.plan).monthlyEmails, used: data };
}

/** 送出前先看：會傳給幾位、這個月的額度夠不夠 */
export async function audienceAction(input: AudienceInput): Promise<Audience> {
  const parsed = audienceInput.safeParse(input);
  if (!parsed.success) return { error: text.errors.count };
  const { channelId, tag } = parsed.data;
  const ctx = await requireContext();
  const channel = channelId ? await ownLine(ctx.db, ctx.workspace.id, channelId) : null;
  if (channelId && !channel) return { error: text.errors.channel };
  if (!channelId && !newsletterReady()) return { error: text.errors.notReady };
  const [audience, quota] = await Promise.all([
    // 不用 head：參數會放進網址，null 會變成文字「null」
    ctx.db
      .rpc("broadcast_audience", { p_workspace: ctx.workspace.id, p_kind: channelId ? "line" : "email", p_channel: channelId as string, p_tag: (tag || null) as string }, { count: "exact" })
      .limit(1),
    channel ? readLineQuota(channel) : readEmailQuota(ctx),
  ]);
  if (audience.error) return { error: text.errors.count };
  return { count: audience.count ?? 0, quota };
}

const mailInput = z.object({
  subject: z.string().trim().min(1).max(BROADCAST_MAX.subject),
  body: z.string().trim().min(1).max(BROADCAST_MAX.email),
  button: broadcastButton.nullable(),
  address: z.string().trim().min(1).max(BROADCAST_MAX.address),
});

/** 哪一格沒填好 */
function inputError(error: z.ZodError): string {
  const field = error.issues[0].path[0];
  return field === "button" ? text.errors.button : field === "subject" ? text.errors.subject : field === "address" ? text.errors.address : text.errors.text;
}

/** 寄一封給自己看看。內容和粉絲收到的一樣，但退訂連結沒有作用。 */
export async function testNewsletterAction(input: z.input<typeof mailInput>): Promise<{ ok: true } | { error: string }> {
  const parsed = mailInput.safeParse(input);
  if (!parsed.success) return { error: inputError(parsed.error) };
  const { user, workspace } = await requireContext();
  if (!newsletterReady()) return { error: text.errors.notReady };
  try {
    if (!(await allow(adminDb(), limitKey("news-test", user.id), TEST_LIMIT))) return { error: text.errors.testLimit };
    const { subject, ...rest } = parsed.data;
    const write = newsletterFor({ organizer: workspace.name, subject: `${text.testPrefix}${subject}`, replyTo: user.email, ...rest });
    await sendEmail(write(user.email, "00000000-0000-0000-0000-000000000000"));
    return { ok: true };
  } catch (err) {
    console.error("[broadcast] 試寄失敗：", err instanceof Error ? err.message : err);
    return { error: text.errors.test };
  }
}

const shared = {
  /** 由畫面產生，斷線後再按一次不會多送 */
  id: z.string().uuid(),
  tag: z.string().trim().max(200),
  /** 商家確認時看到的人數。實際人數比這個多就要重新確認。 */
  expected: z.number().int().min(1),
};
const sendInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("line"), ...shared, channelId: z.string().uuid(), body: z.string().trim().min(1).max(BROADCAST_MAX.text), button: broadcastButton.nullable() }),
  z.object({ kind: z.literal("email"), ...shared, ...mailInput.shape }),
]);

export async function sendBroadcastAction(input: z.input<typeof sendInput>): Promise<{ ok: true } | { error: string; recount?: boolean }> {
  const parsed = sendInput.safeParse(input);
  if (!parsed.success) return { error: inputError(parsed.error) };
  const news = parsed.data;
  const { id, tag, body, button, expected, kind } = news;
  const { db, workspace, user } = await requireContext();
  const admin = adminDb();
  if (news.kind === "line") {
    const channel = await ownLine(db, workspace.id, news.channelId);
    if (!channel) return { error: text.errors.channel };
    const quota = await readLineQuota(channel);
    const left = quota ? quotaLeft(quota) : null;
    // 額度不夠時 LINE 會整批退回，先擋下來。同一次送出重按時已經建立了，不再檢查。
    const { data: existing } = await admin.from("broadcasts").select("id").eq("id", id).eq("workspace_id", workspace.id).maybeSingle();
    if (!existing && left !== null && left < expected) return { error: text.quotaShort(left), recount: true };
  } else if (!newsletterReady()) return { error: text.errors.notReady };

  const { data, error } = await admin
    .rpc("create_broadcast", {
      p_id: id,
      p_workspace: workspace.id,
      p_user: user.id,
      p_kind: kind,
      p_channel: (news.kind === "line" ? news.channelId : null) as string,
      p_tag: (tag || null) as string,
      p_subject: (news.kind === "email" ? news.subject : null) as string,
      p_body: body,
      p_button: button,
      p_expected: expected,
      p_batch: batchSize(kind, body),
      ...(news.kind === "email" ? { p_limit: getPlan(workspace.plan).monthlyEmails, p_since: monthStartIso(), p_reply_to: user.email, p_address: news.address } : {}),
    })
    .single();
  if (error) {
    console.error("[broadcast] 無法建立：", error.message);
    return { error: text.errors.failed };
  }
  if (data.result === "changed") return { error: text.errors.changed(data.total), recount: true };
  if (data.result === "empty") return { error: text.errors.empty, recount: true };
  if (data.result === "channel") return { error: text.errors.channel };
  if (data.result === "paused") return { error: text.paused };
  if (data.result === "limit") {
    const quota = await readEmailQuota({ db, workspace });
    return { error: text.emailShort(quota ? (quotaLeft(quota) ?? 0) : 0), recount: true };
  }
  // 下次自動帶入；沒存到不影響這一次
  if (news.kind === "email") await db.from("workspaces").update({ mail_address: news.address }).eq("id", workspace.id);
  after(() => broadcastNow(admin));
  revalidatePath("/app/broadcasts");
  return { ok: true };
}

/** 停止還沒送出去的部分 */
export async function stopBroadcastAction(id: string): Promise<{ ok: true } | { error: string }> {
  const parsed = z.string().uuid().safeParse(id);
  if (!parsed.success) return { error: text.errors.stop };
  const { workspace } = await requireContext();
  const { error } = await adminDb().rpc("stop_broadcast", { p_workspace: workspace.id, p_broadcast: parsed.data, p_error: text.stoppedByYou });
  if (error) return { error: text.errors.stop };
  revalidatePath("/app/broadcasts");
  return { ok: true };
}
