import { randomBytes, randomUUID } from "node:crypto";
import { FLOW_TEMPLATES } from "../src/lib/flow/templates";
import { SOURCES } from "../src/lib/source";
import { newEmail, sql, turnOnTwoStep } from "./helpers";

// 塞大量假資料的商家：長名字、長文字、很多按鈕，用來檢查版面。

const LONG = "小安美妝與她的秋冬限定保養聯名企劃官方旗艦店台北信義";
const WORD = "Supercalifragilisticexpialidocious_long_username_without_break";
const TAGS = ["油肌", "乾肌", "高預算", "想要試用包而且住在外島需要另外計算運費", "VIP", "回購", "2026秋冬", "team-buy-group-leader"];

const questions = Array.from({ length: 4 }, (_, i) => ({
  prompt: `第 ${i + 1} 題：你平常最在意的保養重點是什麼？可以選最接近你的那一個就好`,
  options: Array.from({ length: 4 }, (_, j) => ({ label: `${LONG.slice(j, j + 22)}選項${j + 1}`, tag: TAGS[(i + j) % TAGS.length].slice(0, 20), result: j })),
}));
const results = Array.from({ length: 4 }, (_, i) => ({ title: `${LONG.slice(0, 18)}型${i + 1}`, body: `${LONG}。`.repeat(4), tag: `結果${i + 1}` }));

const base = {
  theme: "leaf",
  organizer: LONG.slice(0, 26),
  intro: `${LONG}。填完幾個問題就能拿到完整的整理表，送完為止。`.repeat(2),
  questions: [],
  results: [],
  giftName: "秋冬保養完整整理表與試用包申請連結",
  thanks: `${LONG}，謝謝你的參加！`.repeat(3),
  giftUrl: "https://gift.example.com/a/very/long/path/that/should/not/break/the/layout?with=query&and=more",
  rules: "",
  winners: 1,
};

export type Seed = Awaited<ReturnType<typeof seedHeavyWorkspace>>;

export async function seedHeavyWorkspace() {
  return sql(async (db) => {
    const insert = async (table: string, row: Record<string, unknown>): Promise<string> => {
      const names = Object.keys(row);
      const values = names.map((n) => (row[n] !== null && typeof row[n] === "object" && !Array.isArray(row[n]) && !(row[n] instanceof Date) ? JSON.stringify(row[n]) : row[n]));
      const { rows } = await db.query(`insert into ${table} (${names.join(", ")}) values (${names.map((_, i) => `$${i + 1}`).join(", ")}) returning *`, values);
      return rows[0].id;
    };
    const email = `${"very-long-mailbox-name-".repeat(2)}${newEmail("heavy")}`;
    const userId = await insert("accounts.users", { email, verified_at: new Date() });
    const ws = await insert("public.workspaces", { name: LONG, created_by: userId });
    await insert("public.workspace_members", { workspace_id: ws, user_id: userId, role: "owner" });
    await insert("public.platform_admins", { user_id: userId }).catch(() => "");
    await turnOnTwoStep(db, userId);
    // 平台管理的來源清單：每一種來源都有、數字很大
    await db.query("insert into accounts.signups (day, source, count) select (now() at time zone 'Asia/Taipei')::date, s, 123456 from unnest($1::text[]) s on conflict do nothing", [Object.keys(SOURCES)]);

    const channel = await insert("public.channels", { workspace_id: ws, platform: "instagram", mode: "simulated", external_id: `sim_${randomUUID()}`, name: LONG, username: WORD.slice(0, 40).toLowerCase() });
    await db.query("update public.channels set ai_enabled = true, ai_auto = true, ai_knowledge = $2, ai_persona = $3 where id = $1", [channel, `${LONG}。\n`.repeat(20), LONG]);
    const flows: string[] = [];
    for (const [i, template] of FLOW_TEMPLATES.entries()) flows.push(await insert("public.flows", { workspace_id: ws, name: `${LONG}${i}`, definition: template.definition }));
    const campaigns: string[] = [];
    for (let i = 0; i < 8; i++) {
      campaigns.push(
        await insert("public.campaigns", {
          workspace_id: ws, channel_id: channel, name: `${LONG} 第 ${i + 1} 檔`, status: ["draft", "active", "paused"][i % 3], flow_id: flows[i % flows.length],
          keywords: TAGS, exclude_keywords: ["不要"], public_replies: [LONG.repeat(2), "已私訊你囉"], match_mode: "contains_any",
        }),
      );
    }
    for (let i = 0; i < 4; i++) await insert("public.dm_rules", { workspace_id: ws, channel_id: channel, name: `${LONG}規則${i}`, keywords: TAGS, flow_id: flows[0] });
    const contacts: string[] = [];
    for (let i = 0; i < 30; i++) {
      const id = await insert("public.contacts", {
        workspace_id: ws, channel_id: channel, external_user_id: `u${i}`, username: i % 5 ? `fan_${i}` : `${WORD}${i}`.slice(0, 60), display_name: i % 3 ? `粉絲${i}` : `${LONG}${i}`,
        email: i % 4 ? null : `${WORD.toLowerCase()}${i}@example.test`, tags: TAGS.slice(0, i % 9), needs_human: i % 6 === 0, last_inbound_at: new Date(Date.now() - i * 3600_000),
      });
      contacts.push(id);
      for (let j = 0; j < (i === 0 ? 24 : 2); j++) {
        await insert("public.messages", {
          workspace_id: ws, channel_id: channel, contact_id: id, direction: j % 2 ? "out" : "in", kind: j === 0 ? "comment" : "dm", body: j % 3 ? `${LONG}。`.repeat((j % 4) + 1) : `https://example.com/${WORD}`,
          source: j % 2 ? "ai" : "user", status: j % 2 ? "sent" : "received", created_at: new Date(Date.now() - (30 - j) * 60_000),
        }).catch((err) => { throw new Error(`messages: ${err.message}`); });
      }
    }

    for (let i = 0; i < 8; i++) await insert("public.ai_answers", { contact_id: contacts[0], workspace_id: ws, channel_id: channel, question: i % 3 ? `${LONG}？` : WORD, answer: i % 2 ? `${LONG}。`.repeat(5) : WORD.repeat(3) });
    // 等商家確認的 AI 草稿：每一種原因各一則
    for (const [i, [reason, topic]] of ([["sensitive", "partnership"], ["mode", null], ["unsure", null], ["busy", null]] as const).entries()) {
      await insert("public.ai_drafts", { contact_id: contacts[i + 1], workspace_id: ws, channel_id: channel, reply_to: `m${i}`, question: LONG, asked_at: new Date(), body: i % 2 ? WORD.repeat(4) : `${LONG}。`.repeat(10), reason, topic });
    }

    const pages: Record<string, { id: string; slug: string }> = {};
    const page = async (name: string, title: string, content: object, more: object = {}) => {
      const slug = randomBytes(8).toString("hex").slice(0, 12);
      pages[name] = { slug, id: await insert("public.activity_pages", { workspace_id: ws, slug, title, status: "live", tags: TAGS.slice(0, 5).map((t) => t.slice(0, 20)), content: { ...base, ...content }, ...more }) };
      return pages[name].id;
    };
    const soon = new Date(Date.now() + 7 * 86400_000);
    await page("claim", "秋冬保養完整整理表免費索取", { kind: "claim", questions: questions.slice(0, 3) });
    await page("quiz", "測驗：你的肌膚今年秋冬最需要的是什麼", { kind: "quiz", questions, results });
    const draw = await page("draw", "追蹤抽三組旗艦保養禮盒加一年份試用包", { kind: "draw", rules: `${LONG}。每人限參加一次，得獎者以 Email 通知。\n`.repeat(6), winners: 10, giftUrl: "" }, { ends_at: soon });
    await page("ended", "已經暫停的活動", { kind: "claim" }, { status: "paused" });
    await page("english", "Free autumn skincare worksheet for sensitive skin types", { kind: "claim", organizer: "Little An Beauty Supply Company", intro: "Answer a few quick questions and get the full worksheet." }, { locale: "en" });

    // 可以用 LINE 領取的活動，以及從 LINE 來的得獎者
    const lineOn = await insert("public.channels", { workspace_id: ws, platform: "line", mode: "live", external_id: `U${randomBytes(16).toString("hex")}`, name: `${LONG}LINE`, username: "liaoshu_official_account_long", status: "connected" });
    await page("line", "加 LINE 領取秋冬保養完整整理表", { kind: "claim", questions: questions.slice(0, 1) }, { line_channel_id: lineOn });
    await page("lineDraw", "用 LINE 參加旗艦保養禮盒抽獎", { kind: "draw", rules: `${LONG}。\n`.repeat(6), winners: 3, giftUrl: "" }, { line_channel_id: lineOn, ends_at: soon });
    await page("lineEnglish", "Free autumn skincare worksheet on LINE", { kind: "claim", organizer: "Little An Beauty Supply Company", intro: "Hi!", giftName: "Full worksheet" }, { locale: "en", line_channel_id: lineOn });
    for (let i = 0; i < 45; i++) {
      const fanEmail = i % 7 ? `fan${i}@example.test` : `${WORD.toLowerCase()}${i}@example.test`;
      const person = await insert("public.people", { workspace_id: ws, display_name: i % 4 ? null : `${LONG}${i}`, tags: TAGS.slice(0, i % 9).map((t) => t.slice(0, 20)), first_reachable_at: new Date(Date.now() - i * 7200_000), source_page_id: i % 2 ? draw : pages.claim.id });
      await insert("public.contact_points", { workspace_id: ws, person_id: person, kind: "email", value: fanEmail, value_key: fanEmail, verified_at: new Date(), opted_out_at: i % 11 ? null : new Date() });
      if (i % 3 === 0) {
        const contact = await insert("public.contacts", { workspace_id: ws, channel_id: lineOn, external_user_id: `U${randomBytes(16).toString("hex")}`, display_name: `LINE 得獎${i}`, person_id: person });
        await insert("public.contact_points", { workspace_id: ws, person_id: person, contact_id: contact, kind: "line", value: contact, value_key: contact, verified_at: new Date() });
      }
      await insert("public.page_entries", { workspace_id: ws, page_id: draw, person_id: person, email: fanEmail, email_key: fanEmail, consent_text: "同意", token_hash: randomUUID(), confirmed_at: new Date() });
    }
    // 已經截止並抽過獎的活動
    await db.query("begin");
    await db.query("alter table public.activity_pages disable trigger activity_pages_guard");
    await db.query("update public.activity_pages set ends_at = now() - interval '1 minute' where id = $1", [draw]);
    await db.query("alter table public.activity_pages enable trigger activity_pages_guard");
    await db.query("commit");
    await db.query("select public.draw_winners($1, $2, $3, $4, null)", [ws, draw, randomUUID(), userId]);
    // 留言後私訊活動頁，加上各種處理結果的留言
    const pageCampaign = await insert("public.campaigns", {
      workspace_id: ws, channel_id: channel, name: `${LONG} 私訊活動頁`, status: "active", page_id: pages.claim.id, dm_text: LONG.repeat(3), post_scope: "specific", post_ids: ["post-1", WORD],
      match_mode: "any", keywords: [], public_replies: [LONG],
    });
    for (let i = 0; i < 40; i++) {
      const comment = { workspace_id: ws, channel_id: channel, contact_id: contacts[i % 30], campaign_id: i % 4 ? pageCampaign : null };
      const result = ["handled", "handled", "skipped", "failed"][i % 4];
      await insert("public.messages", {
        ...comment, direction: "in", kind: "comment", body: i % 5 ? `${LONG}。`.repeat((i % 4) + 1) : WORD.repeat(2), source: "user", status: "received", external_id: `log_${ws}_${i}`,
        payload: { comment_id: `log_${ws}_${i}`, post_id: "post-1" }, result, result_note: result === "skipped" ? "這位粉絲在這篇貼文已經回覆過了" : null, created_at: new Date(Date.now() - i * 60_000),
      });
      if (result !== "handled") continue;
      for (const [kind, status, error] of [["public_reply", "sent", null], ["private_reply", i % 3 ? "sent" : "failed", i % 3 ? null : `(#10) ${WORD} ${LONG}`]] as const) {
        await insert("public.messages", { ...comment, direction: "out", kind, body: LONG, source: "campaign", status, error, payload: { comment_id: `log_${ws}_${i}` } });
      }
    }
    await db.query("update public.contacts set waiting_since = last_inbound_at, waiting_reason = case when needs_human then 'human' when exists (select 1 from public.ai_drafts d where d.contact_id = contacts.id) then 'draft' else 'message' end where id = any($1)", [contacts.slice(0, 20)]);
    await db.query("update public.contacts set person_id = (select id from public.people where workspace_id = $1 order by first_reachable_at desc limit 1) where id = any($2)", [ws, contacts.slice(0, 3)]);
    // LINE 官方帳號：還差一步的、已經連好的，以及從 LINE 來的粉絲
    const line = await insert("public.channels", {
      workspace_id: ws, platform: "line", mode: "live", external_id: `U${randomBytes(16).toString("hex")}`, name: `${LONG}官方帳號`, username: "123abcde", status: "error",
      status_detail: "Webhook 還沒打開。到「設定 → 回應設定」打開後，再檢查一次。",
    });
    const lineReady = await insert("public.channels", { workspace_id: ws, platform: "line", mode: "simulated", external_id: `sim_${randomUUID()}`, name: "LINE 模擬帳號", username: "line_demo" });
    // Threads：一位粉絲回了好幾則長回覆
    const threads = await insert("public.channels", { workspace_id: ws, platform: "threads", mode: "simulated", external_id: `sim_${randomUUID()}`, name: `${LONG}Threads`, username: "liaoshu_threads_long_name" });
    const threadsContact = await insert("public.contacts", { workspace_id: ws, channel_id: threads, external_user_id: "amy_lin_with_a_very_long_username", username: "amy_lin_with_a_very_long_username", last_inbound_at: new Date(), waiting_since: new Date(), waiting_reason: "message" });
    for (let i = 0; i < 4; i += 1) {
      await insert("public.messages", { workspace_id: ws, channel_id: threads, contact_id: threadsContact, direction: "in", kind: "comment", body: i % 2 ? `${LONG}？` : `這個什麼時候會補貨 ${i}`, source: "user", status: "received", external_id: `th_${randomUUID()}`, payload: JSON.stringify({ post_id: "1", permalink: "https://www.threads.com/@amy/post/x" }), created_at: new Date(Date.now() - 60_000 * (5 - i)) });
    }
    const lineContacts: string[] = [];
    for (let i = 0; i < 6; i++) {
      const id = await insert("public.contacts", { workspace_id: ws, channel_id: line, external_user_id: `U${randomBytes(16).toString("hex")}`, display_name: i % 2 ? `LINE 粉絲${i}` : `${LONG}${i}`, last_inbound_at: new Date(Date.now() - 60_000 * (i + 1)) });
      await db.query("select public.line_fan($1, $2, now())", [id, i !== 1]);
      await insert("public.messages", { workspace_id: ws, channel_id: line, contact_id: id, direction: "in", kind: "dm", body: `${LONG}？`, source: "user", status: "received" });
      lineContacts.push(id);
    }
    for (let i = 0; i < 6; i++) {
      const [status, sent] = [["sending", 500], ["done", 1234], ["failed", 0]][i % 3] as [string, number];
      await insert("public.broadcasts", {
        id: randomUUID(), workspace_id: ws, created_by: userId, kind: "line", channel_id: i % 2 ? lineReady : line, tag: i % 2 ? null : TAGS[3], body: i % 2 ? `${WORD}\n${LONG}` : `${LONG}。`.repeat(8), status, total: 1234, sent, failed: status === "failed" ? 1234 : i === 1 ? 34 : 0,
        ...(i > 2 ? { kind: "email", channel_id: null, subject: `${WORD}${LONG}`, bounced: 12, complained: 3 } : {}),
        error: status === "failed" ? `這個月的 LINE 訊息額度用完了：${WORD}` : null, created_at: new Date(Date.now() - i * 3600_000),
      });
    }
    await insert("public.email_pauses", { workspace_id: ws, reason: "bounced" });
    const openDraw = await page("openDraw", "進行中的抽獎活動名稱也可以很長很長很長", { kind: "draw", rules: `${LONG}。\n`.repeat(6), winners: 3, giftUrl: "" }, { ends_at: soon });
    for (let i = 0; i < 5; i++) {
      await insert("public.page_reports", { workspace_id: ws, page_id: i < 3 ? pages.claim.id : pages.quiz.id, reason: ["scam", "fake", "other"][i % 3], detail: i % 2 ? "" : `${WORD}${LONG}。`.repeat(4), reporter: randomUUID() });
    }
    return { userId, ws, line, lineReady, threads, threadsContact, lineContacts, contacts, flows, campaigns, pageCampaign, pages, draw, openDraw };
  });
}
