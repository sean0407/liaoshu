import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { ingestAndProcess, processEvent, ingestEvents } from "@/lib/engine/process";
import { FLOW_TEMPLATES } from "@/lib/flow/templates";
import { encodePayload } from "@/lib/flow/types";
import { parseWebhook } from "@/lib/meta/webhook";
import { monthKey } from "@/lib/plans";
import { consumeUsage, getMonthlyUsage, recordAiUsage, releaseUsage } from "@/lib/usage";
import { encryptSecret } from "@/lib/crypto";
import { deliverQueued, deliverStale } from "@/lib/engine/deliver";
import { completeDeletion, requestDeletion } from "@/lib/meta/deletion";
import { POST as deletionCallback } from "@/app/api/meta/data-deletion/route";
import { createHmac } from "node:crypto";
import { simulateComment, simulateMessage, simulatePostback } from "@/lib/sim";

// 整合測試：對本機 Supabase 跑完整的「Webhook 事件 → 引擎 → 訊息佇列」流程，
// 以及多租戶隔離（RLS）。需要先執行 supabase start。

process.loadEnvFile(".env.local");

type Db = SupabaseClient<Database>;
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const admin: Db = createClient<Database>(url, process.env.SUPABASE_SECRET_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

type Tenant = { userId: string; email: string; password: string; workspaceId: string; client: Db };
const createdUsers: string[] = [];

async function createTenant(label: string): Promise<Tenant> {
  const email = `${label}-${randomUUID().slice(0, 8)}@test.local`;
  const password = `pw-${randomUUID()}`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(error?.message ?? "createUser failed");
  createdUsers.push(data.user.id);
  const client: Db = createClient<Database>(url, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error) throw new Error(signIn.error.message);
  const ws = await client.rpc("create_workspace", { p_name: `${label} 工作區` });
  if (ws.error || !ws.data) throw new Error(ws.error?.message ?? "create_workspace failed");
  return { userId: data.user.id, email, password, workspaceId: ws.data, client };
}

async function createChannel(workspaceId: string, platform: "instagram" | "facebook") {
  const { data, error } = await admin
    .from("channels")
    .insert({ workspace_id: workspaceId, platform, mode: "simulated", external_id: `sim_${randomUUID()}`, name: `測試${platform}` })
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message);
  return data;
}

async function createFlow(tenant: Tenant, templateId: string) {
  const template = FLOW_TEMPLATES.find((t) => t.id === templateId)!;
  const { data, error } = await tenant.client
    .from("flows")
    .insert({ workspace_id: tenant.workspaceId, name: template.name, definition: template.definition })
    .select("id")
    .single();
  if (error || !data) throw new Error(error?.message);
  return data.id;
}

async function outbound(contactExternalId: string, channelId: string) {
  const { data: contact } = await admin
    .from("contacts")
    .select("*")
    .eq("channel_id", channelId)
    .eq("external_user_id", contactExternalId)
    .single();
  const { data: messages } = await admin
    .from("messages")
    .select("direction, kind, body, payload, source, status")
    .eq("contact_id", contact!.id)
    .eq("direction", "out")
    .order("created_at", { ascending: true });
  return { contact: contact!, messages: messages ?? [] };
}

let a: Tenant;
let b: Tenant;

beforeAll(async () => {
  a = await createTenant("alpha");
  b = await createTenant("beta");
});

afterAll(async () => {
  for (const id of createdUsers) {
    const { data: workspaces } = await admin.from("workspaces").select("id").eq("created_by", id);
    for (const ws of workspaces ?? []) await admin.from("workspaces").delete().eq("id", ws.id);
    await admin.auth.admin.deleteUser(id);
  }
});

describe("留言活動（Instagram 模擬帳號）", () => {
  it("追蹤後領取：留言 → 公開回覆＋一則私訊 → 點按鈕 → 依追蹤狀態分支", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    const flowId = await createFlow(a, "follow-gate");
    const { data: campaign, error } = await a.client
      .from("campaigns")
      .insert({
        workspace_id: a.workspaceId,
        channel_id: channel.id,
        name: "領取活動",
        keywords: ["+1"],
        public_replies: ["已私訊你囉 {{name}}"],
        flow_id: flowId,
      })
      .select("id")
      .single();
    expect(error).toBeNull();
    await admin.from("campaigns").update({ status: "active" }).eq("id", campaign!.id);

    const user = { id: "u_amy", username: "amy" };
    const first = await ingestAndProcess(admin, parseWebhook(simulateComment(channel, user, { postId: "post1", text: "＋１ 想要" })));
    expect(first.map((o) => o.status)).toEqual(["processed"]);

    let state = await outbound(user.id, channel.id);
    expect(state.messages.map((m) => [m.kind, m.status])).toEqual([
      ["public_reply", "simulated"],
      ["private_reply", "simulated"],
    ]);
    expect(state.messages[0].body).toBe("已私訊你囉 amy");
    expect(state.messages[1].body).toContain("嗨 amy");
    expect(state.contact.flow_state).toMatchObject({ flow_id: flowId, node_id: "ask", awaiting: "choice" });

    // 同一人在同一篇貼文再留言一次：不重複觸發
    const again = await ingestAndProcess(admin, parseWebhook(simulateComment(channel, user, { postId: "post1", text: "+1" })));
    expect(again[0].status).toBe("ignored");
    expect((await outbound(user.id, channel.id)).messages).toHaveLength(2);

    // 不符合關鍵字的留言：不觸發
    const other = await ingestAndProcess(admin, parseWebhook(simulateComment(channel, { id: "u_bob", username: "bob" }, { postId: "post1", text: "好看" })));
    expect(other[0].status).toBe("ignored");

    // 還沒追蹤就點按鈕 → 重試訊息
    await ingestAndProcess(admin, parseWebhook(simulatePostback(channel, user, { title: "我已追蹤", payload: encodePayload(flowId, "check") })));
    state = await outbound(user.id, channel.id);
    expect(state.messages.at(-1)!.body).toContain("還沒看到你的追蹤");

    // 追蹤後再點 → 貼標籤並送出連結，流程結束
    await admin.from("contacts").update({ is_follower: true }).eq("id", state.contact.id);
    await ingestAndProcess(admin, parseWebhook(simulatePostback(channel, user, { title: "我已追蹤", payload: encodePayload(flowId, "check") })));
    state = await outbound(user.id, channel.id);
    expect(state.messages.at(-1)!.body).toContain("專屬連結");
    expect(state.messages.at(-1)!.kind).toBe("dm");
    expect(state.contact.tags).toEqual(["已領取"]);
    expect(state.contact.flow_state).toBeNull();

    const { count } = await admin.from("campaign_hits").select("id", { count: "exact", head: true }).eq("campaign_id", campaign!.id);
    expect(count).toBe(1);
  });

  it("Meta 重送同一個事件只處理一次；同時領取同一事件只有一方成功", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    const flowId = await createFlow(a, "link");
    const created = await a.client
      .from("campaigns")
      .insert({
        workspace_id: a.workspaceId,
        channel_id: channel.id,
        name: "任何留言",
        match_mode: "any",
        once_per_user: false,
        public_replies: ["謝謝留言"],
        flow_id: flowId,
      })
      .select("id")
      .single();
    await admin.from("campaigns").update({ status: "active" }).eq("id", created.data!.id);
    const payload = simulateComment(channel, { id: "u_dup", username: "dup" }, { postId: "p", text: "hi" });
    const events = parseWebhook(payload);
    const [id] = await ingestEvents(admin, events);
    expect(await ingestEvents(admin, events)).toEqual([]);

    const results = await Promise.all([processEvent(admin, id), processEvent(admin, id)]);
    expect(results.map((r) => r.status).sort()).toEqual(["processed", "skipped"]);
    expect((await outbound("u_dup", channel.id)).messages).toHaveLength(2);
  });

  it("收集 Email：私訊關鍵字觸發流程，格式錯誤重問，正確後存入名單", async () => {
    const channel = await createChannel(a.workspaceId, "facebook");
    const flowId = await createFlow(a, "collect-email");
    await a.client.from("dm_rules").insert({
      workspace_id: a.workspaceId,
      channel_id: channel.id,
      name: "索取資料",
      keywords: ["資料"],
      flow_id: flowId,
    });
    const user = { id: "u_cat", name: "陳小貓" };
    await ingestAndProcess(admin, parseWebhook(simulateMessage(channel, user, { text: "我想要資料" })));
    await ingestAndProcess(admin, parseWebhook(simulatePostback(channel, user, { title: "好，我要", payload: encodePayload(flowId, "ask") })));
    await ingestAndProcess(admin, parseWebhook(simulateMessage(channel, user, { text: "不知道耶" })));
    await ingestAndProcess(admin, parseWebhook(simulateMessage(channel, user, { text: "Cat@Example.com" })));

    const state = await outbound(user.id, channel.id);
    expect(state.messages.map((m) => m.body.slice(0, 5))).toEqual(["嗨！留下 ", "請輸入你的", "這個 Em", "收到了，謝"]);
    expect(state.contact.email).toBe("cat@example.com");
    expect(state.contact.tags).toEqual(["已留 Email"]);
    expect(state.contact.last_inbound_at).not.toBeNull();
  });

  it("AI 回覆：沒有規則符合時交給 AI；顧客要求真人時轉人工且之後不再自動回", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    await admin
      .from("channels")
      .update({ ai_enabled: true, ai_knowledge: "營業時間 10-18", ai_handoff_keywords: ["真人"] })
      .eq("id", channel.id);
    const user = { id: "u_ai", username: "ai_user" };
    const seen: string[] = [];
    const deps = {
      ai: async (input: { history: { role: string; text: string }[] }) => {
        seen.push(input.history.at(-1)!.text);
        return { text: "我們 10 點到 18 點營業", handoff: false };
      },
    };

    await ingestAndProcess(admin, parseWebhook(simulateMessage(channel, user, { text: "請問幾點開" })), deps);
    let state = await outbound(user.id, channel.id);
    expect(state.messages.map((m) => [m.source, m.body])).toEqual([["ai", "我們 10 點到 18 點營業"]]);
    expect(seen).toEqual(["請問幾點開"]);

    await ingestAndProcess(admin, parseWebhook(simulateMessage(channel, user, { text: "我要找真人" })), deps);
    state = await outbound(user.id, channel.id);
    expect(state.contact.needs_human).toBe(true);
    expect(state.messages.at(-1)!.source).toBe("system");

    const after = await ingestAndProcess(admin, parseWebhook(simulateMessage(channel, user, { text: "有人在嗎" })), deps);
    expect(after[0].status).toBe("ignored");
    expect(seen).toHaveLength(1);
  });

  it("AI 用量紀錄：每次呼叫記一筆 token；沒有產生回覆時照記但退回額度；只有伺服器讀得到", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    await admin.from("channels").update({ ai_enabled: true }).eq("id", channel.id);
    const usage = { model: "claude-haiku-5-5", inputTokens: 120, outputTokens: 40, cacheWriteTokens: 900, cacheReadTokens: 0 };
    const answers = [
      { text: "我們 10 點開", handoff: false, usage },
      { text: "", handoff: false, usage: { ...usage, cacheWriteTokens: 0, cacheReadTokens: 900 } },
      { text: "幫你轉真人", handoff: true, usage },
    ];
    const deps = { ai: async () => answers.shift()! };
    const before = (await getMonthlyUsage(admin, a.workspaceId)).aiSimulated;

    const u1 = { id: `u_log_${randomUUID().slice(0, 6)}`, username: "l1" };
    const first = await ingestAndProcess(admin, parseWebhook(simulateMessage(channel, u1, { text: "幾點開" })), deps);
    expect(first[0]).toMatchObject({ status: "processed", reason: "AI 回覆" });
    const second = await ingestAndProcess(admin, parseWebhook(simulateMessage(channel, u1, { text: "嗯" })), deps);
    expect(second[0]).toMatchObject({ status: "ignored", reason: "AI 沒有產生回覆" });
    const u2 = { id: `u_log_${randomUUID().slice(0, 6)}`, username: "l2" };
    await ingestAndProcess(admin, parseWebhook(simulateMessage(channel, u2, { text: "退款" })), deps);

    const { data: rows } = await admin
      .from("ai_usage_log")
      .select("model, simulated, outcome, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens")
      .eq("channel_id", channel.id)
      .order("id", { ascending: true });
    expect(rows?.map((r) => r.outcome)).toEqual(["reply", "empty", "handoff"]);
    expect(rows?.[0]).toMatchObject({ model: "claude-haiku-5-5", simulated: true, input_tokens: 120, output_tokens: 40, cache_write_tokens: 900 });
    expect(rows?.[1]).toMatchObject({ cache_write_tokens: 0, cache_read_tokens: 900 });
    // 空回覆不算額度：三次呼叫只扣兩則
    expect((await getMonthlyUsage(admin, a.workspaceId)).aiSimulated).toBe(before + 2);
    expect((await outbound(u1.id, channel.id)).messages.map((m) => m.body)).toEqual(["我們 10 點開"]);

    const summary = await admin.rpc("ai_usage_summary", { p_since: new Date(Date.now() - 3600_000).toISOString() });
    expect(summary.error).toBeNull();
    const haiku = summary.data?.find((r) => r.model === "claude-haiku-5-5" && r.simulated);
    expect(haiku?.calls).toBeGreaterThanOrEqual(3);

    // 商家自己的連線讀不到紀錄，也不能呼叫加總函式
    const own = await a.client.from("ai_usage_log").select("id").eq("channel_id", channel.id);
    expect(own.data ?? []).toHaveLength(0);
    const denied = await a.client.rpc("ai_usage_summary", { p_since: new Date(0).toISOString() });
    expect(denied.error).not.toBeNull();

    // 刪除社群帳號後紀錄保留，channel_id 變成 null
    const ids = (await admin.from("ai_usage_log").select("id").eq("channel_id", channel.id)).data!.map((r) => r.id);
    await admin.from("channels").delete().eq("id", channel.id);
    const kept = await admin.from("ai_usage_log").select("channel_id").in("id", ids);
    expect(kept.data?.map((r) => r.channel_id)).toEqual([null, null, null]);

    // 呼叫 AI 期間帳號剛好被刪掉：紀錄照寫，channel_id 留空
    const model = `claude-haiku-5-5-race-${randomUUID().slice(0, 6)}`;
    await recordAiUsage(admin, { workspaceId: a.workspaceId, channelId: channel.id, simulated: true, usage: { ...usage, model }, outcome: "reply" });
    const race = await admin.from("ai_usage_log").select("channel_id, workspace_id").eq("model", model);
    expect(race.data).toEqual([{ channel_id: null, workspace_id: a.workspaceId }]);
  });

  it("免費方案每月留言觸發次數用完後不再觸發（只計真實帳號，模擬帳號不受影響）", async () => {
    // 真實帳號但沒有存取權杖：引擎照常處理，送出時因為沒有權杖而標記失敗，不會連到 Meta。
    const { data: channel } = await admin
      .from("channels")
      .insert({ workspace_id: b.workspaceId, platform: "instagram", mode: "live", external_id: `live_${randomUUID()}`, name: "真實帳號" })
      .select("*")
      .single();
    if (!channel) throw new Error("建立真實帳號失敗");
    const flowId = await createFlow(b, "link");
    const { data: campaign } = await b.client
      .from("campaigns")
      .insert({ workspace_id: b.workspaceId, channel_id: channel.id, name: "額度測試", match_mode: "any", flow_id: flowId })
      .select("id")
      .single();
    await admin.from("campaigns").update({ status: "active" }).eq("id", campaign!.id);
    // 本月額度已用完（免費方案 100 次）
    expect(
      (await admin.from("usage_counters").upsert({ workspace_id: b.workspaceId, month: monthKey(), kind: "trigger_live", count: 100 })).error,
    ).toBeNull();

    const out = await ingestAndProcess(admin, parseWebhook(simulateComment(channel, { id: "u_over", username: "over" }, { postId: "p", text: "hi" })));
    expect(out[0]).toMatchObject({ status: "ignored", reason: "本月留言觸發次數已達方案上限" });
    // 被擋下的留言不留觸發紀錄、也不多扣額度
    const { count: blockedHits } = await admin
      .from("campaign_hits")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", campaign!.id);
    expect(blockedHits).toBe(0);
    expect((await getMonthlyUsage(admin, b.workspaceId)).triggerLive).toBe(100);

    // 同一個工作區的模擬帳號不佔額度，額度用完也照樣能測試
    const sim = await createChannel(b.workspaceId, "instagram");
    const { data: simCampaign } = await b.client
      .from("campaigns")
      .insert({ workspace_id: b.workspaceId, channel_id: sim.id, name: "模擬額度測試", match_mode: "any", flow_id: flowId })
      .select("id")
      .single();
    await admin.from("campaigns").update({ status: "active" }).eq("id", simCampaign!.id);
    const simOut = await ingestAndProcess(admin, parseWebhook(simulateComment(sim, { id: "u_sim", username: "sim" }, { postId: "p", text: "hi" })));
    expect(simOut[0].status).toBe("processed");

    // 升級後恢復
    await admin.from("workspaces").update({ plan: "starter" }).eq("id", b.workspaceId);
    const ok = await ingestAndProcess(admin, parseWebhook(simulateComment(channel, { id: "u_ok", username: "ok" }, { postId: "p", text: "hi" })));
    expect(ok[0].status).toBe("processed");
    expect((await getMonthlyUsage(admin, b.workspaceId)).triggerLive).toBe(101);
    await admin.from("workspaces").update({ plan: "free" }).eq("id", b.workspaceId);

    // 刪掉活動不會讓用量歸零
    await b.client.from("campaigns").delete().eq("id", campaign!.id);
    expect((await getMonthlyUsage(admin, b.workspaceId)).triggerLive).toBe(101);
  });
});

describe("多租戶隔離", () => {
  it("看不到別的工作區的資料", async () => {
    const channelA = await createChannel(a.workspaceId, "instagram");
    await createFlow(a, "link");
    for (const table of ["channels", "flows", "campaigns", "contacts", "messages", "campaign_hits", "dm_rules"] as const) {
      const { data, error } = await b.client.from(table).select("workspace_id");
      expect(error, table).toBeNull();
      expect((data ?? []).every((r) => r.workspace_id === b.workspaceId), table).toBe(true);
    }
    const { data: direct } = await b.client.from("channels").select("id").eq("id", channelA.id);
    expect(direct).toEqual([]);
    const { data: workspaces } = await b.client.from("workspaces").select("id");
    expect(workspaces!.map((w) => w.id)).toEqual([b.workspaceId]);
  });

  it("不能把別人的帳號或流程掛到自己的活動，也不能寫進別人的工作區", async () => {
    const channelA = await createChannel(a.workspaceId, "instagram");
    const channelB = await createChannel(b.workspaceId, "instagram");
    const flowA = await createFlow(a, "link");

    const hijackChannel = await b.client
      .from("campaigns")
      .insert({ workspace_id: b.workspaceId, channel_id: channelA.id, name: "x", match_mode: "any" });
    expect(hijackChannel.error).not.toBeNull();

    const hijackFlow = await b.client
      .from("campaigns")
      .insert({ workspace_id: b.workspaceId, channel_id: channelB.id, name: "x", flow_id: flowA });
    expect(hijackFlow.error).not.toBeNull();

    const intoOther = await b.client
      .from("campaigns")
      .insert({ workspace_id: a.workspaceId, channel_id: channelA.id, name: "x" });
    expect(intoOther.error).not.toBeNull();

    const edit = await b.client.from("flows").update({ name: "被改了" }).eq("id", flowA).select("id");
    expect(edit.data).toEqual([]);
  });

  it("客戶端不能自己改方案、新增帳號、讀取權杖或偽造訊息", async () => {
    const channelB = await createChannel(b.workspaceId, "instagram");

    // 啟用活動要走伺服器（檢查方案上限），客戶端不能直接把狀態寫成啟用
    const selfActive = await b.client
      .from("campaigns")
      .insert({ workspace_id: b.workspaceId, channel_id: channelB.id, name: "偷啟用", status: "active" });
    expect(selfActive.error).not.toBeNull();
    const draft = await b.client
      .from("campaigns")
      .insert({ workspace_id: b.workspaceId, channel_id: channelB.id, name: "草稿" })
      .select("id, status")
      .single();
    expect(draft.data?.status).toBe("draft");
    const flip = await b.client.from("campaigns").update({ status: "active" }).eq("id", draft.data!.id);
    expect(flip.error).not.toBeNull();

    await b.client.from("workspaces").update({ plan: "business" }).eq("id", b.workspaceId);
    const { data: ws } = await admin.from("workspaces").select("plan").eq("id", b.workspaceId).single();
    expect(ws!.plan).toBe("free");

    const addChannel = await b.client
      .from("channels")
      .insert({ workspace_id: b.workspaceId, platform: "instagram", external_id: "123", name: "偷加" });
    expect(addChannel.error).not.toBeNull();

    const secrets = await b.client.from("channel_secrets").select("*");
    expect(secrets.data ?? []).toEqual([]);
    const events = await b.client.from("webhook_events").select("*");
    expect(events.data ?? []).toEqual([]);

    const { data: contact } = await admin
      .from("contacts")
      .insert({ workspace_id: b.workspaceId, channel_id: channelB.id, external_user_id: "u_x" })
      .select("id")
      .single();
    const fake = await b.client.from("messages").insert({
      workspace_id: b.workspaceId,
      channel_id: channelB.id,
      contact_id: contact!.id,
      direction: "out",
      kind: "dm",
      body: "偽造",
      status: "queued",
    });
    expect(fake.error).not.toBeNull();

    const claim = await b.client.rpc("claim_webhook_event", { p_id: randomUUID() });
    expect(claim.error).not.toBeNull();
  });

  it("按鈕帶回別的工作區的流程 ID 時不會執行", async () => {
    const channelB = await createChannel(b.workspaceId, "instagram");
    const flowA = await createFlow(a, "link");
    const out = await ingestAndProcess(
      admin,
      parseWebhook(simulatePostback(channelB, { id: "u_evil", username: "evil" }, { title: "x", payload: encodePayload(flowA, "link") })),
    );
    expect(out[0].status).toBe("ignored");
    expect((await outbound("u_evil", channelB.id)).messages).toHaveLength(0);
  });
});

describe("用量計數", () => {
  it("佔用額度是原子的：到上限就擋，上限 0 一律擋，null 不限", async () => {
    const now = new Date("2031-05-10T00:00:00Z");
    expect(await consumeUsage(admin, a.workspaceId, "ai_simulated", 2, now)).toBe(true);
    expect(await consumeUsage(admin, a.workspaceId, "ai_simulated", 2, now)).toBe(true);
    expect(await consumeUsage(admin, a.workspaceId, "ai_simulated", 2, now)).toBe(false);
    expect(await consumeUsage(admin, a.workspaceId, "ai_live", 0, now)).toBe(false);
    expect(await consumeUsage(admin, a.workspaceId, "trigger_live", null, now)).toBe(true);

    const results = await Promise.all(Array.from({ length: 10 }, () => consumeUsage(admin, a.workspaceId, "ai_live", 3, now)));
    expect(results.filter(Boolean)).toHaveLength(3);
    expect(await getMonthlyUsage(admin, a.workspaceId, now)).toEqual({ triggerLive: 1, aiLive: 3, aiSimulated: 2 });
  });

  it("帶用途代號時同一個代號只扣一次、只退一次", async () => {
    const now = new Date("2031-06-10T00:00:00Z");
    const key = `ai:test:${randomUUID()}`;
    expect(await consumeUsage(admin, a.workspaceId, "ai_live", 5, now, key)).toBe(true);
    expect(await consumeUsage(admin, a.workspaceId, "ai_live", 5, now, key)).toBe(true);
    const both = await Promise.all([consumeUsage(admin, a.workspaceId, "ai_live", 5, now, `${key}-2`), consumeUsage(admin, a.workspaceId, "ai_live", 5, now, `${key}-2`)]);
    expect(both).toEqual([true, true]);
    expect((await getMonthlyUsage(admin, a.workspaceId, now)).aiLive).toBe(2);
    await releaseUsage(admin, a.workspaceId, "ai_live", now, key);
    await releaseUsage(admin, a.workspaceId, "ai_live", now, key);
    expect((await getMonthlyUsage(admin, a.workspaceId, now)).aiLive).toBe(1);
  });

  it("跨月重試退回用量時，退回當初扣的月份", async () => {
    const may = new Date("2031-07-20T00:00:00Z");
    const june = new Date("2031-08-02T00:00:00Z");
    const key = `ai:month:${randomUUID()}`;
    expect(await consumeUsage(admin, a.workspaceId, "ai_live", null, may, key)).toBe(true);
    await releaseUsage(admin, a.workspaceId, "ai_live", june, key);
    expect((await getMonthlyUsage(admin, a.workspaceId, may)).aiLive).toBe(0);
    expect((await getMonthlyUsage(admin, a.workspaceId, june)).aiLive).toBe(0);
  });

  it("客戶端讀得到自己的用量，但不能改、也不能自己呼叫佔用函式", async () => {
    const now = new Date("2031-05-10T00:00:00Z");
    expect((await getMonthlyUsage(a.client, a.workspaceId, now)).aiSimulated).toBe(2);
    expect((await getMonthlyUsage(b.client, a.workspaceId, now)).aiSimulated).toBe(0);

    const reset = await a.client.from("usage_counters").update({ count: 0 }).eq("workspace_id", a.workspaceId).select("count");
    expect(reset.data ?? []).toEqual([]);
    const wipe = await a.client.from("usage_counters").delete().eq("workspace_id", a.workspaceId).select("count");
    expect(wipe.data ?? []).toEqual([]);
    const rpc = await a.client.rpc("consume_usage", { p_workspace: a.workspaceId, p_month: monthKey(now), p_kind: "ai_live", p_limit: 999 });
    expect(rpc.error).not.toBeNull();
    expect((await getMonthlyUsage(admin, a.workspaceId, now)).aiSimulated).toBe(2);
  });

  it("模擬帳號的 AI 試用則數用完後改回示範文字，清除對話紀錄也不會重新計算", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    await admin.from("channels").update({ ai_enabled: true }).eq("id", channel.id);
    const fresh = { ...channel, ai_enabled: true };
    let calls = 0;
    const ai = async () => {
      calls += 1;
      return { text: "AI 的回答", handoff: false };
    };

    const before = (await getMonthlyUsage(admin, a.workspaceId)).aiSimulated;
    const first = await ingestAndProcess(admin, parseWebhook(simulateMessage(fresh, { id: "u_ai", username: "ai" }, { text: "請問營業時間" })), { ai });
    expect(first[0].status).toBe("processed");
    expect(calls).toBe(1);
    expect((await getMonthlyUsage(admin, a.workspaceId)).aiSimulated).toBe(before + 1);

    // 把本月試用則數設成已用完，再清掉這位顧客的所有紀錄
    await admin.from("usage_counters").upsert({ workspace_id: a.workspaceId, month: monthKey(), kind: "ai_simulated", count: 50 });
    await admin.from("contacts").delete().eq("channel_id", channel.id);

    const second = await ingestAndProcess(admin, parseWebhook(simulateMessage(fresh, { id: "u_ai", username: "ai" }, { text: "再問一次" })), { ai });
    expect(second[0].status).toBe("processed");
    expect(calls).toBe(1);
    const state = await outbound("u_ai", channel.id);
    expect(state.messages.at(-1)!.body).toContain("試用則數已用完");
    expect((await getMonthlyUsage(admin, a.workspaceId)).aiSimulated).toBe(50);
  });
});

describe("事件重試", () => {
  it("同一個事件重新處理時，不會重複記錄顧客的留言，也不會重複回覆", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    const flowId = await createFlow(a, "link");
    const { data: campaign } = await a.client
      .from("campaigns")
      .insert({ workspace_id: a.workspaceId, channel_id: channel.id, name: "重試測試", match_mode: "any", flow_id: flowId })
      .select("id")
      .single();
    await admin.from("campaigns").update({ status: "active" }).eq("id", campaign!.id);

    const events = parseWebhook(simulateComment(channel, { id: "u_retry", username: "retry" }, { postId: "p", text: "hi" }));
    const [eventId] = await ingestEvents(admin, events);
    expect((await processEvent(admin, eventId)).status).toBe("processed");

    // 模擬「處理完但狀態沒寫成功」：狀態與原始內容都還是處理前的樣子，再處理一次
    await admin.from("webhook_events").update({ status: "failed", payload: events[0] as never }).eq("id", eventId);
    const again = await processEvent(admin, eventId);
    expect(again).toMatchObject({ status: "ignored", reason: "這位顧客已經觸發過這個活動" });

    const { data: contact } = await admin.from("contacts").select("id").eq("channel_id", channel.id).eq("external_user_id", "u_retry").single();
    const { data: rows } = await admin.from("messages").select("direction, kind").eq("contact_id", contact!.id);
    expect(rows!.filter((r) => r.direction === "in")).toHaveLength(1);
    expect(rows!.filter((r) => r.direction === "out")).toHaveLength(1);
  });

  it("觸發後中途失敗會還原觸發紀錄，重試時顧客仍然收得到回覆", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    const flowId = await createFlow(a, "link");
    const { data: campaign } = await a.client
      .from("campaigns")
      .insert({
        workspace_id: a.workspaceId,
        channel_id: channel.id,
        name: "中途失敗測試",
        match_mode: "any",
        flow_id: flowId,
        public_reply_enabled: true,
        public_replies: ["已私訊你囉"],
      })
      .select("id")
      .single();
    await admin.from("campaigns").update({ status: "active" }).eq("id", campaign!.id);
    const [eventId] = await ingestEvents(admin, parseWebhook(simulateComment(channel, { id: "u_undo", username: "undo" }, { postId: "p", text: "hi" })));

    // 第一次處理：挑公開回覆時出錯
    const broken = await processEvent(admin, eventId, {
      random: () => {
        throw new Error("boom");
      },
    });
    expect(broken.status).toBe("failed");
    const hits = () => admin.from("campaign_hits").select("id", { count: "exact", head: true }).eq("campaign_id", campaign!.id);
    expect((await hits()).count).toBe(0);
    expect((await outbound("u_undo", channel.id)).messages).toHaveLength(0);

    // 重試：完整處理一次
    const retried = await processEvent(admin, eventId);
    expect(retried.status).toBe("processed");
    expect((await hits()).count).toBe(1);
    expect((await outbound("u_undo", channel.id)).messages).toHaveLength(2);
  });

  it("處理中的事件要等領取滿 5 分鐘才能被重新領取", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    const [eventId] = await ingestEvents(admin, parseWebhook(simulateComment(channel, { id: "u_claim", username: "c" }, { postId: "p", text: "x" })));
    // 事件很早就建立，但剛剛才被領取
    await admin
      .from("webhook_events")
      .update({ status: "processing", attempts: 1, created_at: new Date(Date.now() - 3600_000).toISOString(), claimed_at: new Date().toISOString() })
      .eq("id", eventId);
    expect((await admin.rpc("claim_webhook_event", { p_id: eventId })).data ?? []).toHaveLength(0);

    await admin.from("webhook_events").update({ claimed_at: new Date(Date.now() - 6 * 60_000).toISOString() }).eq("id", eventId);
    expect((await admin.rpc("claim_webhook_event", { p_id: eventId })).data ?? []).toHaveLength(1);
  });
});

/** 改掉事件的傳訊時間（模擬 Meta 延遲很久才送到，或事件在佇列裡卡很久） */
function withTimestamp(payload: Record<string, unknown>, timestamp: number): Record<string, unknown> {
  const copy = structuredClone(payload) as { entry: { time: number; messaging: { timestamp: number }[] }[] };
  copy.entry[0].time = timestamp;
  copy.entry[0].messaging[0].timestamp = timestamp;
  return copy;
}

describe("私訊的 24 小時時限、轉真人與重試", () => {
  // 前面的測試把本月 AI 試用則數設成用完了，這裡先歸零。
  beforeAll(async () => {
    await admin.from("usage_counters").upsert({ workspace_id: a.workspaceId, month: monthKey(), kind: "ai_simulated", count: 0 });
  });

  it("超過 24 小時才處理的私訊不回覆，也不會把最後傳訊時間往回改", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    await admin.from("channels").update({ ai_enabled: true }).eq("id", channel.id);
    const fresh = { ...channel, ai_enabled: true };
    const user = { id: "u_late", username: "late" };
    let calls = 0;
    const ai = async () => {
      calls += 1;
      return { text: "回覆", handoff: false };
    };

    await ingestAndProcess(admin, parseWebhook(simulateMessage(fresh, user, { text: "現在的問題" })), { ai });
    const { contact: before } = await outbound(user.id, channel.id);
    expect(calls).toBe(1);

    const old = Date.now() - 25 * 3600_000;
    const late = await ingestAndProcess(admin, parseWebhook(withTimestamp(simulateMessage(fresh, user, { text: "昨天的問題" }), old)), { ai });
    expect(late[0]).toMatchObject({ status: "ignored", reason: "這則訊息超過 24 小時才收到，已經不能回覆" });
    expect(calls).toBe(1);
    const { contact: after, messages } = await outbound(user.id, channel.id);
    expect(messages).toHaveLength(1);
    expect(after.last_inbound_at).toBe(before.last_inbound_at);
  });

  it("轉真人之後，符合私訊關鍵字規則的訊息也不再自動回覆；轉真人會結束進行中的流程", async () => {
    const channel = await createChannel(a.workspaceId, "facebook");
    const flowId = await createFlow(a, "collect-email");
    await a.client.from("dm_rules").insert({ workspace_id: a.workspaceId, channel_id: channel.id, name: "資料", keywords: ["資料"], flow_id: flowId });
    const user = { id: "u_human", name: "等真人" };

    // 先進入流程，停在等顧客點按鈕
    await ingestAndProcess(admin, parseWebhook(simulateMessage(channel, user, { text: "資料" })));
    const { contact } = await outbound(user.id, channel.id);
    expect(contact.flow_state).not.toBeNull();
    const sentBefore = (await outbound(user.id, channel.id)).messages.length;

    // 商家把這位顧客標成待真人處理
    await admin.from("contacts").update({ needs_human: true }).eq("id", contact.id);
    const result = await ingestAndProcess(admin, parseWebhook(simulateMessage(channel, user, { text: "我要資料" })));
    expect(result[0]).toMatchObject({ status: "ignored", reason: "等待真人客服回覆" });
    // 顧客直接打出按鈕上的文字，也不會接續流程
    const typed = await ingestAndProcess(admin, parseWebhook(simulateMessage(channel, user, { text: "好，我要" })));
    expect(typed[0]).toMatchObject({ status: "ignored", reason: "等待真人客服回覆" });
    expect((await outbound(user.id, channel.id)).messages).toHaveLength(sentBefore);

    // AI 判斷要轉真人時，順便結束進行中的流程
    const ch2 = await createChannel(a.workspaceId, "instagram");
    await admin.from("channels").update({ ai_enabled: true }).eq("id", ch2.id);
    const u2 = { id: "u_handoff2", username: "h2" };
    await ingestAndProcess(admin, parseWebhook(simulateMessage(ch2, u2, { text: "退貨" })), {
      ai: async () => ({ text: "幫你轉真人", handoff: true }),
    });
    expect((await outbound(u2.id, ch2.id)).contact).toMatchObject({ needs_human: true, flow_state: null });
  });

  it("私訊事件重新處理時不會重複回覆，AI 只呼叫一次、用量只算一次", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    await admin.from("channels").update({ ai_enabled: true }).eq("id", channel.id);
    const fresh = { ...channel, ai_enabled: true };
    let calls = 0;
    const ai = async () => {
      calls += 1;
      return { text: "AI 回答", handoff: false };
    };
    const before = (await getMonthlyUsage(admin, a.workspaceId)).aiSimulated;
    const dmEvents = parseWebhook(simulateMessage(fresh, { id: "u_dmretry", username: "r" }, { text: "問題" }));
    const [eventId] = await ingestEvents(admin, dmEvents);
    expect((await processEvent(admin, eventId, { ai })).status).toBe("processed");

    // 模擬「回覆排好了，但事件狀態沒寫成功」：狀態與原始內容都還是處理前的樣子，再處理一次
    await admin.from("webhook_events").update({ status: "failed", payload: dmEvents[0] as never }).eq("id", eventId);
    const again = await processEvent(admin, eventId, { ai });
    expect(again).toMatchObject({ status: "processed", reason: "這則訊息已經回覆過" });
    expect(calls).toBe(1);
    expect((await outbound("u_dmretry", channel.id)).messages).toHaveLength(1);
    expect((await getMonthlyUsage(admin, a.workspaceId)).aiSimulated).toBe(before + 1);
  });

  it("同一位顧客的兩則訊息同時進來，流程只往前走一次", async () => {
    const channel = await createChannel(a.workspaceId, "facebook");
    const flowId = await createFlow(a, "collect-email");
    const user = { id: "u_race", name: "同時" };
    await ingestAndProcess(admin, parseWebhook(simulatePostback(channel, user, { title: "好，我要", payload: encodePayload(flowId, "ask") })));
    expect((await outbound(user.id, channel.id)).contact.flow_state).toMatchObject({ awaiting: "input" });

    const results = await Promise.all([
      ingestAndProcess(admin, parseWebhook(simulateMessage(channel, user, { text: "one@example.com" }))),
      ingestAndProcess(admin, parseWebhook(simulateMessage(channel, user, { text: "two@example.com" }))),
    ]);
    expect(results.flat().map((r) => r.status).sort()).toEqual(["ignored", "processed"]);
    const state = await outbound(user.id, channel.id);
    expect(state.messages.filter((m) => m.body.startsWith("收到了"))).toHaveLength(1);
    expect(["one@example.com", "two@example.com"]).toContain(state.contact.email);
    expect(state.contact.flow_state).toBeNull();
  });
});

describe("送出佇列", () => {
  async function liveChannelWithToken(workspaceId: string) {
    const { data: channel } = await admin
      .from("channels")
      .insert({ workspace_id: workspaceId, platform: "instagram", mode: "live", external_id: `live_${randomUUID()}`, name: "真實帳號" })
      .select("*")
      .single();
    await admin.from("channel_secrets").insert({ channel_id: channel!.id, access_token_enc: encryptSecret("test-token-not-real") });
    return channel!;
  }

  async function queueDm(channel: { id: string; workspace_id: string }, contactId: string, body: string, minutesAgo = 0) {
    const { data } = await admin
      .from("messages")
      .insert({
        workspace_id: channel.workspace_id,
        channel_id: channel.id,
        contact_id: contactId,
        direction: "out",
        kind: "dm",
        body,
        source: "flow",
        status: "queued",
        created_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
      })
      .select("id")
      .single();
    return data!.id;
  }

  it("真實帳號的私訊在佇列裡等超過 24 小時，送出前會擋下，不連到 Meta", async () => {
    const channel = await liveChannelWithToken(b.workspaceId);
    const { data: contact } = await admin
      .from("contacts")
      .insert({
        workspace_id: b.workspaceId,
        channel_id: channel.id,
        external_user_id: "u_window",
        last_inbound_at: new Date(Date.now() - 25 * 3600_000).toISOString(),
      })
      .select("id")
      .single();
    const id = await queueDm(channel, contact!.id, "遲到的回覆");
    expect(await deliverQueued(admin, contact!.id)).toEqual({ sent: 0, failed: 1 });
    const { data: row } = await admin.from("messages").select("status, error").eq("id", id).single();
    expect(row).toMatchObject({ status: "failed" });
    expect(row!.error).toContain("24 小時");
  });

  it("兩個處理程序同時送同一位顧客的訊息：每則只送一次", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    const { data: contact } = await admin
      .from("contacts")
      .insert({ workspace_id: a.workspaceId, channel_id: channel.id, external_user_id: "u_parallel" })
      .select("id")
      .single();
    for (let i = 0; i < 4; i += 1) await queueDm(channel, contact!.id, `第 ${i + 1} 則`, 4 - i);
    const results = await Promise.all([deliverQueued(admin, contact!.id), deliverQueued(admin, contact!.id)]);
    expect(results[0].sent + results[1].sent).toBe(4);
    const { data: rows } = await admin.from("messages").select("status, attempts").eq("contact_id", contact!.id);
    expect(rows!.every((r) => r.status === "simulated" && r.attempts === 1)).toBe(true);
  });

  it("同一位顧客有訊息正在送出時，其他處理程序不插隊；卡住超過 5 分鐘才標成中斷", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    const { data: contact } = await admin
      .from("contacts")
      .insert({ workspace_id: a.workspaceId, channel_id: channel.id, external_user_id: "u_order" })
      .select("id")
      .single();
    const first = await queueDm(channel, contact!.id, "第一則", 2);
    const second = await queueDm(channel, contact!.id, "第二則", 1);
    // 第一則已被另一個處理程序領走、正在送出
    await admin.from("messages").update({ status: "sending", sending_at: new Date().toISOString() }).eq("id", first);

    expect(await deliverQueued(admin, contact!.id)).toEqual({ sent: 0, failed: 0 });
    expect((await admin.from("messages").select("status").eq("id", second).single()).data!.status).toBe("queued");

    // 很久以前建立、但剛剛才開始送：不算卡住
    await admin.from("messages").update({ created_at: new Date(Date.now() - 3600_000).toISOString() }).eq("id", first);
    await deliverStale(admin);
    expect((await admin.from("messages").select("status").eq("id", first).single()).data!.status).toBe("sending");

    // 開始送出超過 5 分鐘：標成中斷，後面的訊息接著送
    await admin.from("messages").update({ sending_at: new Date(Date.now() - 6 * 60_000).toISOString() }).eq("id", first);
    await deliverStale(admin, 0);
    expect((await admin.from("messages").select("status").eq("id", first).single()).data!.status).toBe("failed");
    expect((await admin.from("messages").select("status").eq("id", second).single()).data!.status).toBe("simulated");
  });
});

describe("方案上限", () => {
  it("同時啟用多個活動也不會超過方案上限", async () => {
    const channel = await createChannel(b.workspaceId, "instagram");
    const ids: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const { data } = await b.client
        .from("campaigns")
        .insert({ workspace_id: b.workspaceId, channel_id: channel.id, name: `上限 ${i}`, match_mode: "any", public_replies: ["hi"] })
        .select("id")
        .single();
      ids.push(data!.id);
    }
    await admin.from("campaigns").update({ status: "paused" }).eq("workspace_id", b.workspaceId).eq("status", "active");
    const results = await Promise.all(
      ids.map((id) => admin.rpc("activate_campaign", { p_workspace: b.workspaceId, p_campaign: id, p_limit: 2 })),
    );
    expect(results.filter((r) => r.data === true)).toHaveLength(2);
    const { count } = await admin.from("campaigns").select("id", { count: "exact", head: true }).eq("workspace_id", b.workspaceId).eq("status", "active");
    expect(count).toBe(2);

    // 不能啟用別的工作區的活動
    expect((await admin.rpc("activate_campaign", { p_workspace: a.workspaceId, p_campaign: ids[3], p_limit: null as unknown as number })).data).toBe(false);
    // 客戶端不能直接呼叫
    expect((await b.client.rpc("activate_campaign", { p_workspace: b.workspaceId, p_campaign: ids[3], p_limit: 99 })).error).not.toBeNull();
  });
});

describe("處理中斷與舊資料", () => {
  async function linkCampaign(channelId: string, flowId: string) {
    const { data: campaign } = await a.client
      .from("campaigns")
      .insert({ workspace_id: a.workspaceId, channel_id: channelId, name: "中斷測試", match_mode: "any", flow_id: flowId })
      .select("id")
      .single();
    await admin.from("campaigns").update({ status: "active" }).eq("id", campaign!.id);
    return campaign!.id;
  }

  it("留言觸發處理到一半整個中斷（沒有機會還原），重試時會接手完成，不會被當成已觸發過", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    const campaignId = await linkCampaign(channel.id, await createFlow(a, "link"));
    const user = { id: "u_crash", username: "crash" };
    const commentId = `c_crash_${randomUUID()}`;
    const events = parseWebhook(simulateComment(channel, user, { postId: "p", text: "hi", commentId }));
    const [eventId] = await ingestEvents(admin, events);

    // 模擬上次處理：顧客與觸發紀錄已寫入、還沒完成，也留下一則沒放行的保留訊息
    const { data: contact } = await admin
      .from("contacts")
      .insert({ workspace_id: a.workspaceId, channel_id: channel.id, external_user_id: user.id })
      .select("id")
      .single();
    await admin.from("campaign_hits").insert({
      workspace_id: a.workspaceId,
      campaign_id: campaignId,
      contact_id: contact!.id,
      post_id: "p",
      comment_id: commentId,
      dedupe_key: `${campaignId}:${contact!.id}:p`,
    });
    await admin.from("messages").insert({
      workspace_id: a.workspaceId,
      channel_id: channel.id,
      contact_id: contact!.id,
      direction: "out",
      kind: "private_reply",
      body: "上次沒送出的",
      status: "held",
      created_at: new Date(Date.now() - 10 * 60_000).toISOString(),
    });

    expect((await processEvent(admin, eventId)).status).toBe("processed");
    // 舊的保留訊息不會被送出；deliverStale 會清掉它
    await deliverStale(admin);
    const state = await outbound(user.id, channel.id);
    expect(state.messages.map((m) => [m.kind, m.status])).toEqual([["private_reply", "simulated"]]);
    expect(state.messages[0].body).not.toBe("上次沒送出的");
    const { data: hit } = await admin.from("campaign_hits").select("completed_at").eq("campaign_id", campaignId).single();
    expect(hit!.completed_at).not.toBeNull();

    // 同一位顧客的另一則留言：觸發紀錄已完成，照常擋下
    const other = await ingestAndProcess(admin, parseWebhook(simulateComment(channel, user, { postId: "p", text: "again" })));
    expect(other[0]).toMatchObject({ status: "ignored", reason: "這位顧客已經觸發過這個活動" });
  });

  it("更早的訊息還在保留中時，較新的訊息先等它，不插隊；保留太久的不用等", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    const { data: contact } = await admin
      .from("contacts")
      .insert({ workspace_id: a.workspaceId, channel_id: channel.id, external_user_id: "u_wait_held" })
      .select("id")
      .single();
    const base = { workspace_id: a.workspaceId, channel_id: channel.id, contact_id: contact!.id, direction: "out", kind: "dm" };
    const { data: held } = await admin
      .from("messages")
      .insert({ ...base, body: "較早", status: "held", created_at: new Date(Date.now() - 60_000).toISOString() })
      .select("id")
      .single();
    await admin.from("messages").insert({ ...base, body: "較新", status: "queued" });
    expect(await deliverQueued(admin, contact!.id)).toEqual({ sent: 0, failed: 0 });

    // 保留超過 5 分鐘：是中斷留下的，不再擋
    await admin.from("messages").update({ created_at: new Date(Date.now() - 6 * 60_000).toISOString() }).eq("id", held!.id);
    expect(await deliverQueued(admin, contact!.id)).toEqual({ sent: 1, failed: 0 });
  });

  it("刪除顧客：有訊息正在送出時先不刪；刪除時一起刪掉原始事件；不能刪別的工作區的顧客", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    const user = { id: "u_del", username: "del" };
    await ingestAndProcess(admin, parseWebhook(simulateMessage(channel, user, { text: "嗨" })));
    const [pendingEvent] = await ingestEvents(admin, parseWebhook(simulateMessage(channel, user, { text: "還沒處理" })));
    const { contact } = await outbound(user.id, channel.id);

    expect((await admin.rpc("delete_contact", { p_workspace: b.workspaceId, p_contact: contact.id })).data).toBe("not_found");

    const { data: sending } = await admin
      .from("messages")
      .insert({ workspace_id: a.workspaceId, channel_id: channel.id, contact_id: contact.id, direction: "out", kind: "dm", body: "送出中", status: "sending" })
      .select("id")
      .single();
    expect((await admin.rpc("delete_contact", { p_workspace: a.workspaceId, p_contact: contact.id })).data).toBe("busy");

    await admin.from("messages").update({ status: "sent" }).eq("id", sending!.id);
    // 事件正在處理中：先不刪，避免處理完又把顧客建回來
    await admin.from("webhook_events").update({ status: "processing", claimed_at: new Date().toISOString() }).eq("id", pendingEvent);
    expect((await admin.rpc("delete_contact", { p_workspace: a.workspaceId, p_contact: contact.id })).data).toBe("busy");
    await admin.from("webhook_events").update({ status: "pending" }).eq("id", pendingEvent);
    expect((await admin.rpc("delete_contact", { p_workspace: a.workspaceId, p_contact: contact.id })).data).toBe("deleted");
    expect((await admin.from("contacts").select("id").eq("id", contact.id)).data).toHaveLength(0);
    expect((await admin.from("webhook_events").select("id").eq("id", pendingEvent)).data).toHaveLength(0);
    // 客戶端不能直接呼叫
    expect((await a.client.rpc("delete_contact", { p_workspace: a.workspaceId, p_contact: contact.id })).error).not.toBeNull();
  });

  it("觸發完成時，排好的訊息少了一則（例如被清掉）就不算完成", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    const { data: contact } = await admin
      .from("contacts")
      .insert({ workspace_id: a.workspaceId, channel_id: channel.id, external_user_id: "u_finish" })
      .select("id")
      .single();
    const { data: campaign } = await admin
      .from("campaigns")
      .insert({ workspace_id: a.workspaceId, channel_id: channel.id, name: "完成檢查", keywords: ["x"] })
      .select("id")
      .single();
    const { data: hit } = await admin
      .from("campaign_hits")
      .insert({ workspace_id: a.workspaceId, campaign_id: campaign!.id, contact_id: contact!.id, comment_id: "c_fin", dedupe_key: `fin:${randomUUID()}` })
      .select("id")
      .single();
    const { data: held } = await admin
      .from("messages")
      .insert({ workspace_id: a.workspaceId, channel_id: channel.id, contact_id: contact!.id, direction: "out", kind: "dm", body: "保留", status: "held" })
      .select("id")
      .single();

    const missing = await admin.rpc("finish_campaign_hit", { p_hit: hit!.id, p_messages: [held!.id, randomUUID()] });
    expect(missing.error).not.toBeNull();
    expect((await admin.from("campaign_hits").select("completed_at").eq("id", hit!.id).single()).data!.completed_at).toBeNull();
    expect((await admin.from("messages").select("status").eq("id", held!.id).single()).data!.status).toBe("held");

    expect((await admin.rpc("finish_campaign_hit", { p_hit: hit!.id, p_messages: [held!.id] })).error).toBeNull();
    expect((await admin.from("messages").select("status").eq("id", held!.id).single()).data!.status).toBe("queued");
    // 已完成的不能再標一次
    expect((await admin.rpc("finish_campaign_hit", { p_hit: hit!.id, p_messages: [] })).error).not.toBeNull();
  });

  it("保留中的訊息不會被送出", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    const { data: contact } = await admin
      .from("contacts")
      .insert({ workspace_id: a.workspaceId, channel_id: channel.id, external_user_id: "u_held" })
      .select("id")
      .single();
    const { data: msg } = await admin
      .from("messages")
      .insert({ workspace_id: a.workspaceId, channel_id: channel.id, contact_id: contact!.id, direction: "out", kind: "dm", body: "保留", status: "held" })
      .select("id")
      .single();
    expect(await deliverQueued(admin, contact!.id)).toEqual({ sent: 0, failed: 0 });
    expect((await admin.from("messages").select("status").eq("id", msg!.id).single()).data!.status).toBe("held");
  });

  it("存檔規則上線前留下的循環流程：執行時停止並記錄錯誤，不會什麼都不做就算成功", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    const { data: flow } = await admin
      .from("flows")
      .insert({
        workspace_id: a.workspaceId,
        name: "舊的循環流程",
        // 條件永遠不成立又繞回自己：一則訊息都還沒送就卡住
        definition: {
          start: "c",
          nodes: [
            { id: "c", type: "condition", check: { kind: "has_tag", tag: "never" }, yes: "d", no: "e" },
            { id: "e", type: "tag", add: ["y"], remove: [], next: "c" },
            { id: "d", type: "message", text: "到不了", buttons: [], quickReplies: [], next: null },
          ],
        },
      })
      .select("id")
      .single();
    const campaignId = await linkCampaign(channel.id, flow!.id);
    const result = await ingestAndProcess(admin, parseWebhook(simulateComment(channel, { id: "u_loop", username: "loop" }, { postId: "p", text: "hi" })));
    expect(result[0].status).toBe("failed");
    expect(result[0].reason).toContain("不停重複");
    // 觸發紀錄已還原，也沒有送出任何訊息
    expect((await admin.from("campaign_hits").select("id", { count: "exact", head: true }).eq("campaign_id", campaignId)).count).toBe(0);
    expect((await outbound("u_loop", channel.id)).messages).toHaveLength(0);
  });

  it("轉真人後，顧客自己點按鈕仍然照常接續流程", async () => {
    const channel = await createChannel(a.workspaceId, "facebook");
    const flowId = await createFlow(a, "collect-email");
    const user = { id: "u_btn_human", name: "按鈕" };
    await ingestAndProcess(admin, parseWebhook(simulateMessage(channel, user, { text: "嗨" })));
    const { contact } = await outbound(user.id, channel.id);
    await admin.from("contacts").update({ needs_human: true }).eq("id", contact.id);
    const clicked = await ingestAndProcess(admin, parseWebhook(simulatePostback(channel, user, { title: "好，我要", payload: encodePayload(flowId, "ask") })));
    expect(clicked[0]).toMatchObject({ status: "processed", reason: "接續流程（按鈕）" });
  });
});

describe("Meta 資料刪除請求", () => {
  it("刪除這位 Facebook 使用者授權連結的帳號與其顧客資料，不影響其他帳號", async () => {
    const mine = await createChannel(b.workspaceId, "facebook");
    const others = await createChannel(b.workspaceId, "instagram");
    await admin.from("channel_secrets").insert([
      { channel_id: mine.id, access_token_enc: encryptSecret("t1") },
      { channel_id: others.id, access_token_enc: encryptSecret("t2") },
    ]);
    const past = new Date(Date.now() - 60_000).toISOString();
    await admin.from("channel_grants").insert([
      { channel_id: mine.id, fb_user_id: "1234567890", granted_at: past },
      // 另一位授權者重新授權過同一個帳號，原授權者的紀錄仍在
      { channel_id: mine.id, fb_user_id: "555", granted_at: past },
      { channel_id: others.id, fb_user_id: "999", granted_at: past },
    ]);
    await admin.from("contacts").insert({ workspace_id: b.workspaceId, channel_id: mine.id, external_user_id: "cust" });
    // 這個帳號收到、還沒處理的原始事件
    const [eventId] = await ingestEvents(admin, parseWebhook(simulateMessage(mine, { id: "cust" }, { text: "私訊內容" })));

    const code = await requestDeletion(admin, "1234567890");
    expect(code).toMatch(/^[0-9a-f]{24}$/);
    expect((await admin.from("channels").select("id").eq("id", mine.id)).data).toHaveLength(0);
    expect((await admin.from("contacts").select("id").eq("channel_id", mine.id)).data).toHaveLength(0);
    expect((await admin.from("channel_secrets").select("channel_id").eq("channel_id", mine.id)).data).toHaveLength(0);
    expect((await admin.from("channels").select("id").eq("id", others.id)).data).toHaveLength(1);
    expect((await admin.from("webhook_events").select("id").eq("id", eventId)).data).toHaveLength(0);

    const { data: request } = await admin.from("data_deletion_requests").select("id, status, channels_deleted, fb_user_id").eq("code", code).single();
    expect(request).toMatchObject({ status: "completed", channels_deleted: 1, fb_user_id: "" });
    // 再處理一次不會出錯，也不會重複計算
    expect(await completeDeletion(admin, request!.id)).toBe(0);
  });

  it("回呼端點：沒設定回 503、簽章錯誤回 400、正確時回傳查詢網址與確認碼", async () => {
    const call = (body: string) =>
      deletionCallback(
        new Request("http://localhost/api/meta/data-deletion", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body,
        }),
      );
    const saved = process.env.META_APP_SECRET;
    try {
      delete process.env.META_APP_SECRET;
      expect((await call("signed_request=a.b")).status).toBe(503);

      process.env.META_APP_SECRET = "route-test-secret";
      expect((await call("signed_request=a.b")).status).toBe(400);
      expect((await call("")).status).toBe(400);

      const payload = Buffer.from(
        JSON.stringify({ algorithm: "HMAC-SHA256", user_id: "424242", issued_at: Math.floor(Date.now() / 1000) }),
      ).toString("base64url");
      const sig = createHmac("sha256", "route-test-secret").update(payload).digest("base64url");
      const res = await call(`signed_request=${encodeURIComponent(`${sig}.${payload}`)}`);
      expect(res.status).toBe(200);
      const json = (await res.json()) as { url: string; confirmation_code: string };
      expect(json.confirmation_code).toMatch(/^[0-9a-f]{24}$/);
      expect(json.url).toContain(`/data-deletion?code=${json.confirmation_code}`);
    } finally {
      if (saved === undefined) delete process.env.META_APP_SECRET;
      else process.env.META_APP_SECRET = saved;
    }
  });

  it("請求之後才重新連結的帳號不會被刪", async () => {
    const channel = await createChannel(b.workspaceId, "facebook");
    const { data: request } = await admin
      .from("data_deletion_requests")
      .insert({ code: randomUUID().replace(/-/g, "").slice(0, 24), fb_user_id: "777", created_at: new Date(Date.now() - 60_000).toISOString() })
      .select("id")
      .single();
    await admin.from("channel_grants").insert({ channel_id: channel.id, fb_user_id: "777" });
    expect(await completeDeletion(admin, request!.id)).toBe(0);
    expect((await admin.from("channels").select("id").eq("id", channel.id)).data).toHaveLength(1);
  });

  it("處理完成的事件會清掉原始內容", async () => {
    const channel = await createChannel(a.workspaceId, "instagram");
    const [eventId] = await ingestEvents(admin, parseWebhook(simulateMessage(channel, { id: "u_purge" }, { text: "個資內容" })));
    await processEvent(admin, eventId);
    const { data } = await admin.from("webhook_events").select("payload, from_id, status").eq("id", eventId).single();
    expect(data).toMatchObject({ payload: {}, from_id: "u_purge" });
  });

  it("客戶端讀不到刪除請求與授權紀錄", async () => {
    expect((await a.client.from("channel_grants").select("channel_id")).data ?? []).toHaveLength(0);
    const { data } = await a.client.from("data_deletion_requests").select("id");
    expect(data ?? []).toHaveLength(0);
  });
});

describe("工作區數量", () => {
  it("每個帳號只能建立一個工作區", async () => {
    const second = await a.client.rpc("create_workspace", { p_name: "第二個" });
    expect(second.error?.message).toContain("workspace limit");
  });

  it("同時送出兩次建立請求，也只會建立一個", async () => {
    const email = `race-${randomUUID().slice(0, 8)}@test.local`;
    const password = `pw-${randomUUID()}`;
    const { data } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    createdUsers.push(data.user!.id);
    const client: Db = createClient<Database>(url, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    await client.auth.signInWithPassword({ email, password });
    const results = await Promise.all([
      client.rpc("create_workspace", { p_name: "一" }),
      client.rpc("create_workspace", { p_name: "二" }),
    ]);
    expect(results.filter((r) => !r.error)).toHaveLength(1);
    const { count } = await admin.from("workspace_members").select("user_id", { count: "exact", head: true }).eq("user_id", data.user!.id);
    expect(count).toBe(1);
  });
});
