import "server-only";
import { t } from "@/i18n/app";
import { appUrl } from "../app-url";
import type { Db } from "../db/client";
import type { GraphError } from "../meta/client";
import { withinLimit } from "../plans";
import { fetchBot, lineRequest, lineToken, type LineCredentials } from "./client";
import { lineCredentials, packCredentials } from "./credentials";

// 連結 LINE 官方帳號，並一步一步檢查設定，指出是哪一步沒做好。

export type LineStep = "endpoint" | "enabled" | "delivery";
export type LineCheck = { step: LineStep; problem: string | null };
export type LineSetup = {
  id: string;
  name: string;
  checks: LineCheck[];
  /** 官方帳號目前接著別的工具：要客戶同意才改接過來 */
  otherTool: string | null;
};
export type LineResult = { ok: true; setup: LineSetup } | { ok: false; problem: string };

const text = t.line;
const webhookUrl = () => `${appUrl()}/api/webhooks/line`;
const fail = (problem: string): LineResult => ({ ok: false, problem });
const trouble = (error: GraphError) => (error.transient ? text.problems.busy : text.problems.api(error.message));

/** 還沒連 LINE 就看得出來的填錯 */
export function credentialProblem({ channelId, secret }: LineCredentials): string | null {
  if (!channelId || !secret) return text.problems.missing;
  if (/^[0-9a-f]{32}$/i.test(channelId) && /^\d{10}$/.test(secret)) return text.problems.swapped;
  if (/^@|^U[0-9a-f]{32}$/i.test(channelId)) return text.problems.notChannelId;
  if (!/^\d{10}$/.test(channelId)) return text.problems.badId;
  if (secret.length > 60) return text.problems.accessToken;
  if (!/^[0-9a-f]{32}$/i.test(secret)) return text.problems.badSecret;
  return null;
}

export async function connectLine(db: Db, workspace: { id: string; channels: number | null }, credentials: LineCredentials): Promise<LineResult> {
  const typo = credentialProblem(credentials);
  if (typo) return fail(typo);
  const token = await lineToken(credentials);
  if (!token.ok) return fail(token.error.code === 190 ? text.problems.refused : trouble(token.error));
  const bot = await fetchBot(token.data);
  if (!bot.ok) return fail(bot.error.transient ? text.problems.busy : text.problems.notMessaging);

  const { userId, basicId, displayName, pictureUrl } = bot.data;
  const count = () => db.from("channels").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id).eq("platform", "line").eq("mode", "live");
  const { data: current, error } = await db.from("channels").select("id, workspace_id").eq("platform", "line").eq("external_id", userId).maybeSingle();
  if (error) return fail(text.problems.save);
  if (current && current.workspace_id !== workspace.id) return fail(text.problems.taken);
  const profile = { name: displayName.slice(0, 120) || basicId, username: basicId.replace(/^@/, ""), avatar_url: pictureUrl ?? null };
  let id = current?.id;
  if (!id) {
    const before = await count();
    if (before.error || before.count === null) return fail(text.problems.save);
    if (!withinLimit(workspace.channels, before.count)) return fail(text.problems.limit(workspace.channels ?? 0));
    const { data: created } = await db
      .from("channels")
      .insert({ workspace_id: workspace.id, platform: "line", mode: "live", external_id: userId, ...profile, status: "error", status_detail: text.unfinished })
      .select("id")
      .single();
    if (!created) return fail(text.problems.save);
    id = created.id;
    // 新增後再數一次：同時送出兩次時，超過上限的那個撤回。
    const after = await count();
    if (after.error || after.count === null || !withinLimit(workspace.channels, after.count - 1)) {
      await db.from("channels").delete().eq("id", id);
      return fail(after.error ? text.problems.save : text.problems.limit(workspace.channels ?? 0));
    }
  }
  const saved = await db.from("channel_secrets").upsert({ channel_id: id, ...packCredentials(credentials), updated_at: new Date().toISOString() });
  if (saved.error) {
    if (!current) await db.from("channels").delete().eq("id", id);
    return fail(text.problems.save);
  }
  if (current) await db.from("channels").update(profile).eq("id", id);
  return checkLine(db, workspace.id, id);
}

/** 設定接收網址、確認已開啟、請 LINE 實際送一次。全部通過才標成已連結。replace：同意換掉的那個工具（畫面上看到的網域）。 */
export async function checkLine(db: Db, workspaceId: string, id: string, replace: string | null = null): Promise<LineResult> {
  const { data: channel, error } = await db
    .from("channels")
    .select("id, name, channel_secrets (access_token_enc, meta)")
    .eq("id", id)
    .eq("workspace_id", workspaceId)
    .eq("platform", "line")
    .eq("mode", "live")
    .maybeSingle();
  const secret = [channel?.channel_secrets ?? []].flat()[0];
  const credentials = secret && lineCredentials(secret);
  if (error || !channel || !credentials) return fail(text.problems.notFound);

  const finish = async (setup: Omit<LineSetup, "id" | "name">): Promise<LineResult> => {
    const problem = setup.otherTool ? text.otherTool(setup.otherTool) : setup.checks.find((c) => c.problem)?.problem;
    const { error: saveError } = await db
      .from("channels")
      .update(problem ? { status: "error", status_detail: problem.slice(0, 300) } : { status: "connected", status_detail: null })
      .eq("id", id);
    return saveError ? fail(text.problems.save) : { ok: true, setup: { id, name: channel.name, ...setup } };
  };

  const token = await lineToken(credentials);
  if (!token.ok) {
    if (token.error.code !== 190) return fail(trouble(token.error));
    await db.from("channels").update({ status: "error", status_detail: text.problems.refused }).eq("id", id);
    return fail(text.problems.refused);
  }
  const url = webhookUrl();
  type Endpoint = { endpoint: string; active: boolean };
  const read = () => lineRequest<Endpoint>("GET", "/v2/bot/channel/webhook/endpoint", { token: token.data });

  // 沒設定過會回 404
  let endpoint = await read();
  if (!endpoint.ok && endpoint.error.status !== 404) return fail(trouble(endpoint.error));
  if (!endpoint.ok || endpoint.data.endpoint !== url) {
    const other = endpoint.ok && endpoint.data.endpoint ? hostOf(endpoint.data.endpoint) : null;
    // 看到提示之後又被改接到別的工具，就再問一次
    if (other && other !== replace) return finish({ checks: [], otherTool: other });
    const put = await lineRequest("PUT", "/v2/bot/channel/webhook/endpoint", { token: token.data, json: { endpoint: url } });
    if (!put.ok) return put.error.transient ? fail(text.problems.busy) : finish({ checks: [{ step: "endpoint", problem: text.problems.endpoint(put.error.message) }], otherTool: null });
    endpoint = await read();
    if (!endpoint.ok) return fail(trouble(endpoint.error));
    if (endpoint.data.endpoint !== url) return finish({ checks: [{ step: "endpoint", problem: text.problems.endpoint(hostOf(endpoint.data.endpoint)) }], otherTool: null });
  }
  const test = await lineRequest<{ success: boolean; reason?: string; statusCode?: number }>("POST", "/v2/bot/channel/webhook/test", { token: token.data, json: { endpoint: url } });
  if (!test.ok && test.error.transient) return fail(text.problems.busy);
  return finish({
    checks: [
      { step: "endpoint", problem: null },
      { step: "enabled", problem: endpoint.data.active ? null : text.problems.disabled },
      { step: "delivery", problem: test.ok && test.data.success ? null : text.problems.delivery(test.ok ? `${test.data.reason ?? ""} ${test.data.statusCode ?? ""}`.trim() : test.error.message) },
    ],
    otherTool: null,
  });
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url.slice(0, 60);
  }
}
