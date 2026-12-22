import "server-only";
import Anthropic, { APIConnectionTimeoutError, APIError } from "@anthropic-ai/sdk";
import type { MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/messages/messages";
import { appUrl } from "../app-url";
import { BRAND } from "../brand";
import type { Db } from "../db/client";
import { mailReady, sendEmail } from "../email/send";
import { t } from "@/i18n/app";
import { monthKey } from "../plans";
import { countSubrequest } from "../subrequests";
import { estimateCostUsd, highestCostUsd } from "./pricing";

// 呼叫 Claude 的唯一入口。每次呼叫前先佔住最壞情況的費用，做完換成實際費用，全平台加起來不會超過每月上限。

const API_URL = "https://api.anthropic.com";
const DEFAULT_LIMIT_USD = 50;
/** 做活動與改字最多用到總額的幾成，剩下的留給私訊自動回覆：有人一直做活動，也不會害大家的粉絲沒人回 */
const PAGE_SHARE = 0.7;
/** 用到上限的幾成時通知平台管理員 */
const WARN_AT = 0.8;
const RETRY_WAIT_MS = 1_000;

export type AiFeature = "reply" | "page" | "rewrite";
export type AiCaller = { db: Db; workspaceId: string; channelId?: string | null; simulated?: boolean };
/**
 * off：沒有設定金鑰；budget：這個月的平台總額用完；busy：服務忙線或故障，沒有收費；
 * timeout：等太久；empty：有回應但內容不能用。
 */
export type AiFailure = "off" | "budget" | "busy" | "timeout" | "empty";
export type AiAnswer<T> = { ok: true; value: T } | { ok: false; reason: AiFailure };

export type AiRequest<T> = {
  feature: AiFeature;
  params: MessageCreateParamsNonStreaming;
  /** 把模型輸出的文字變成結果；不能用就回 null 或丟錯 */
  read: (text: string) => T | null;
  /** 記在用量紀錄裡的結果，預設是 ok */
  outcome?: (value: T) => "ok" | "reply" | "handoff";
  timeoutMs: number;
};

export const aiConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY);

/** 每月上限（百萬分之一美元）。設定值看不懂時當成 0，寧可停用也不要沒有上限。 */
export function monthlyLimit(): number {
  const value = process.env.AI_MONTHLY_LIMIT_USD;
  const usd = value ? Number(value) : DEFAULT_LIMIT_USD;
  return Number.isFinite(usd) && usd > 0 ? Math.floor(usd * 1_000_000) : 0;
}

const micro = (usd: number) => Math.ceil(usd * 1_000_000);

/** 這次呼叫最多會花多少：輸入每個字算 2 個 token、全部寫進快取，輸出用到上限 */
function worstCase(params: MessageCreateParamsNonStreaming): number {
  const input = JSON.stringify([params.system, params.messages, params.output_config]).length * 2;
  return micro(highestCostUsd(params.model, input, params.max_tokens));
}

/** 只有服務明確回了錯誤才再試一次；等不到回應時可能已經收費，不重試 */
async function create(client: Anthropic, params: MessageCreateParamsNonStreaming) {
  countSubrequest();
  try {
    return await client.messages.create(params);
  } catch (err) {
    const status = err instanceof APIError ? err.status : undefined;
    if (!status || (status !== 429 && status < 500)) throw err;
    await new Promise((resolve) => setTimeout(resolve, RETRY_WAIT_MS));
    countSubrequest();
    return client.messages.create(params);
  }
}

export async function askClaude<T>(caller: AiCaller, request: AiRequest<T>): Promise<AiAnswer<T>> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return { ok: false, reason: "off" };
  const { db } = caller;
  const { params } = request;
  const month = monthKey();
  const limit = monthlyLimit();
  const reserved = worstCase(params);
  const { data: allowed, error } = await db.rpc("reserve_ai_budget", { p_month: month, p_amount: reserved, p_limit: Math.floor(request.feature === "reply" ? limit : limit * PAGE_SHARE) });
  if (error) throw new Error(`無法確認 AI 費用：${error.message}`);
  if (!allowed) return { ok: false, reason: "budget" };

  const finish = async (actual: number, log: { model: string; outcome: string; tokens?: Anthropic.Usage } | null) => {
    const { data: warn, error } = await db.rpc("finish_ai_call", {
      p_month: month,
      p_reserved: reserved,
      p_actual: actual,
      p_warn: Math.floor(limit * WARN_AT),
      p_log: log && {
        workspace_id: caller.workspaceId,
        channel_id: caller.channelId ?? null,
        simulated: caller.simulated ?? false,
        feature: request.feature,
        model: log.model,
        input_tokens: log.tokens?.input_tokens ?? 0,
        output_tokens: log.tokens?.output_tokens ?? 0,
        cache_write_tokens: log.tokens?.cache_creation_input_tokens ?? 0,
        cache_read_tokens: log.tokens?.cache_read_input_tokens ?? 0,
        outcome: log.outcome,
      },
    });
    // 記不下來時佔住的額度就留著，只會少用、不會超過；已經拿到的結果照樣給客戶。
    if (error) console.error(`[ai] 無法記錄費用：${error.message}`);
    else if (warn) await warnAdmins(db, month, limit);
  };

  // 網址與金鑰都寫明，不讀 SDK 預設的環境變數，免得送到別的地方。AI_BASE_URL 只有測試會用。
  const client = new Anthropic({ apiKey, authToken: null, baseURL: process.env.AI_BASE_URL || API_URL, maxRetries: 0, timeout: request.timeoutMs });
  let message: Anthropic.Message;
  try {
    message = await create(client, params);
  } catch (err) {
    const timeout = err instanceof APIConnectionTimeoutError;
    console.error(`[ai] ${request.feature} 失敗：${timeout ? "等太久" : err instanceof APIError ? `${err.status ?? "連線錯誤"} ${err.type ?? ""}` : "未知錯誤"}`);
    // 等不到回應時服務那邊可能已經算錢，用最壞情況記；其他錯誤不收費。
    await finish(timeout ? reserved : 0, timeout ? { model: params.model, outcome: "timeout" } : null);
    return { ok: false, reason: timeout ? "timeout" : "busy" };
  }

  const text = message.content.find((block) => block.type === "text")?.text ?? "";
  let value: T | null = null;
  try {
    // 被截斷或拒答時輸出不完整，當成沒有結果
    value = message.stop_reason === "end_turn" && text ? request.read(text) : null;
  } catch {
    value = null;
  }
  const { usage } = message;
  const tokens = {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
  };
  const cost = estimateCostUsd(message.model, tokens) ?? estimateCostUsd(params.model, tokens);
  await finish(cost === null ? reserved : micro(cost), { model: message.model, outcome: value === null ? "empty" : (request.outcome?.(value) ?? "ok"), tokens: usage });
  return value === null ? { ok: false, reason: "empty" } : { ok: true, value };
}

/** 寄給所有平台管理員。寄不出去就把記號拿掉，下一次呼叫 AI 時再試。 */
async function warnAdmins(db: Db, month: string, limit: number) {
  const usd = (value: number) => (value / 1_000_000).toFixed(0);
  const text = t.ops.aiBudget(usd(limit * WARN_AT), usd(limit));
  console.error(`[ai] ${text.subject}`);
  try {
    if (!mailReady()) return;
    const { data, error } = await db.rpc("platform_admin_emails");
    if (error) throw new Error(error.message);
    const link = `${appUrl()}/admin`;
    const mail = { fromName: BRAND.name, subject: text.subject, text: `${text.body}\n\n${link}`, html: `<p>${text.body}</p><p><a href="${link}">${link}</a></p>` };
    const results = await Promise.allSettled(data.map((to) => sendEmail({ to, ...mail })));
    // 有一位收到就算通知過了，不重複寄給已經收到的人。
    if (data.length > 0 && results.every((r) => r.status === "rejected")) throw new Error("每一位都沒寄成功");
  } catch (err) {
    console.error("[ai] 費用通知沒寄出去：", err instanceof Error ? err.message : err);
    await db.from("ai_budget").update({ warned_at: null }).eq("month", month);
  }
}
