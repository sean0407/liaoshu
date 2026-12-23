import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { retryCommentAction, saveCampaignAction, setCampaignStatusAction, type CampaignInput } from "@/app/actions/campaigns";
import { makeChallenge } from "@/lib/proof-of-work";
import { claimLinkAction, submitEntryAction } from "@/app/actions/public-page";
import { listComments } from "@/lib/comment-log";
import { deliverQueued, deliverStale } from "@/lib/engine/deliver";
import { ingestAndProcess, ingestEvents, processEvent } from "@/lib/engine/process";
import { parseWebhook } from "@/lib/meta/webhook";
import { claimedContact, claimLink } from "@/lib/pages/contact-link";
import { confirmEntry, purgePageLeftovers, submitEntry } from "@/lib/pages/entries";
import { listFans } from "@/lib/pages/lists";
import { simulateComment } from "@/lib/sim";
import type { Database } from "@/lib/database.types";
import { address, admin, mails, newPage, randomIp, removeTenant, send, sql, tenant, type Tenant } from "./helpers/db";
import { fakeMeta, liveChannel, metaError, type MetaCall } from "./helpers/meta";

// 留言 → 公開回覆＋私訊活動頁 → 粉絲留下信箱，接回同一位粉絲；每則留言查得到結果，失敗可以重試。

const signedIn = vi.hoisted(() => ({ as: null as unknown }));
vi.mock("@/lib/auth", () => ({ requireContext: async () => signedIn.as }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
/** 一個瀏覽器的 cookie */
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: ({ name }: { name: string }) => void jar.delete(name),
  }),
  headers: async () => new Headers(),
}));

let a: Tenant;
let b: Tenant;
beforeAll(async () => {
  [a, b] = await Promise.all([tenant("小安"), tenant("別人")]);
  signedIn.as = { ...(a.ctx as object), plan: { name: "測試", activeCampaigns: null, monthlyTriggers: null } };
});
afterAll(async () => {
  await removeTenant(a);
  await removeTenant(b);
});
afterEach(() => vi.unstubAllGlobals());

type Channel = Awaited<ReturnType<typeof liveChannel>>;
type Campaign = Database["public"]["Tables"]["campaigns"]["Insert"];

async function campaign(channel: Channel, patch: Partial<Campaign>) {
  const { data, error } = await admin
    .from("campaigns")
    .insert({ workspace_id: a.workspaceId, channel_id: channel.id, name: "留言領取", status: "active", match_mode: "any", public_reply_enabled: true, public_replies: ["已私訊你"], ...patch })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}
const fan = () => ({ id: `u_${randomUUID()}`, username: "amy_lin" });
const comment = (channel: Channel, user = fan(), text = "想要") => ingestAndProcess(admin, parseWebhook(simulateComment(channel, user, { postId: "post1", text }))).then((r) => r[0]);
const log = async (channel: Channel, db = a.client) => (await listComments(db, a.workspaceId, null, 1)).rows.filter((r) => r.channel_id === channel.id);
const dmLink = (calls: MetaCall[]) => /\/p\/([a-z0-9]+)\?from=([\w-]+)/.exec(JSON.stringify(calls.map((c) => c.body)))!.slice(1) as [string, string];

/** 粉絲在活動頁留下信箱並點驗證信 */
async function enter(page: { slug: string; updated_at: string }, claim: string | undefined, email = address()) {
  const sent = await submitEntry({ slug: page.slug, revision: page.updated_at, picks: [0], email, consent: true, website: "", claim }, { db: admin, send, ip: randomIp() });
  expect(sent.ok).toBe(true);
  const [, slug, token] = /\/p\/([a-z0-9]+)\/confirm#([\w-]+)/.exec(mails.at(-1)!.text)!;
  expect((await confirmEntry({ slug, token }, admin)).ok).toBe(true);
  return email;
}

describe("留言後私訊活動頁", () => {
  it("公開回覆並私訊一次性連結；粉絲留下信箱後，和留言的帳號是同一位", async () => {
    const channel = await liveChannel(a.workspaceId);
    const page = await newPage(a.workspaceId);
    await campaign(channel, { page_id: page.id, dm_text: "嗨 {{name}}，在這裡：" });
    const calls = fakeMeta();
    const user = fan();
    const outcome = await comment(channel, user);
    expect(outcome.status).toBe("processed");
    vi.unstubAllGlobals();

    // Instagram 的留言回覆與私訊各打一次，私訊用這個帳號自己的位址
    expect(calls.map((c) => c.path.split("/").at(-1))).toEqual(["replies", "messages"]);
    expect(calls[1].path).toBe(`/${channel.external_id}/messages`);
    expect(calls[1].body).toMatchObject({ recipient: { comment_id: expect.any(String) } });
    const [slug, token] = dmLink(calls);
    expect(slug).toBe(page.slug);

    // 後台的對話紀錄只有一般網址，商家點了不會把粉絲的連結用掉；資料庫也不存原本的代碼
    const { data: messages } = await admin.from("messages").select("body, payload").eq("contact_id", outcome.contactId!).eq("direction", "out");
    expect(JSON.stringify(messages)).toContain(`/p/${page.slug}`);
    expect(JSON.stringify(messages)).not.toContain(token);
    expect(messages!.some((m) => m.body === "嗨 amy_lin，在這裡：")).toBe(true);
    expect(JSON.stringify((await admin.from("contact_links").select("*").eq("contact_id", outcome.contactId!)).data)).not.toContain(token);

    const claimed = await claimLink(admin, slug, token);
    expect(claimed?.platform).toBe("instagram");
    expect(await claimedContact(admin, slug, claimed!.claim)).toMatchObject({ name: "@amy_lin" });
    const email = await enter(page, claimed!.claim);
    const { data: contact } = await admin.from("contacts").select("person_id, people (display_name, contact_points (value))").eq("id", outcome.contactId!).single();
    expect(contact!.people).toMatchObject({ display_name: "amy_lin", contact_points: [{ value: email }] });
    const { data: entry } = await admin.from("page_entries").select("consent_text").eq("email", email).single();
    expect(entry!.consent_text).toContain("Instagram");
    const fans = await listFans(a.client, a.workspaceId, { q: email, tag: "", from: "", page: 1 });
    expect(fans.rows[0].contacts).toMatchObject([{ id: outcome.contactId, username: "amy_lin", channels: { platform: "instagram" } }]);
  });

  it("連結只有第一個打開的瀏覽器能用：轉傳給朋友不會把兩個人合在一起", async () => {
    const channel = await liveChannel(a.workspaceId, "facebook");
    const [page, other] = await Promise.all([newPage(a.workspaceId), newPage(a.workspaceId)]);
    await campaign(channel, { page_id: page.id });
    const calls = fakeMeta();
    const { contactId } = await comment(channel);
    vi.unstubAllGlobals();
    const [slug, token] = dmLink(calls);
    expect(calls[1].body).toMatchObject({ message: { attachment: { payload: { template_type: "button" } } } });

    // 拿到別的活動去領不到，也不會用掉
    expect(await claimLink(admin, other.slug, token)).toBeNull();
    const results = await Promise.all([claimLink(admin, slug, token), claimLink(admin, slug, token)]);
    const claims = results.filter((r) => r !== null);
    expect(claims).toHaveLength(1);
    expect(await claimLink(admin, slug, token)).toBeNull();
    expect(await claimedContact(admin, other.slug, claims[0].claim)).toBeNull();
    // 一次性代碼本身不能當成領走後的代碼用
    expect(await claimedContact(admin, slug, token)).toBeNull();

    await enter(page, undefined);
    expect((await admin.from("contacts").select("person_id").eq("id", contactId!).single()).data!.person_id).toBeNull();
    await enter(page, claims[0].claim);
    const first = (await admin.from("contacts").select("person_id").eq("id", contactId!).single()).data!.person_id;
    expect(first).not.toBeNull();
    // 已經接到一位粉絲之後，再用同一個瀏覽器填別的信箱也不會改掉
    await enter(page, claims[0].claim);
    expect((await admin.from("contacts").select("person_id").eq("id", contactId!).single()).data!.person_id).toBe(first);
  });

  it("同一個瀏覽器從兩個帳號的私訊打開同一個活動：每個分頁各接各的，不會用到最後打開的那個", async () => {
    const channel = await liveChannel(a.workspaceId);
    const page = await newPage(a.workspaceId);
    await campaign(channel, { page_id: page.id });
    const calls = fakeMeta();
    const first = await comment(channel);
    const [, one] = dmLink(calls);
    calls.length = 0;
    await comment(channel);
    const [, two] = dmLink(calls);
    vi.unstubAllGlobals();
    jar.clear();
    const tabs = [await claimLinkAction(page.slug, one), await claimLinkAction(page.slug, two)];
    const entry = { slug: page.slug, revision: page.updated_at, picks: [0], consent: true, website: "" };
    const linkedTo = async (from: string | undefined) => {
      const email = address();
      await submitEntryAction({ ...entry, email, from, proof: makeChallenge(`entry:${page.slug}`).answer });
      return (await admin.from("page_entries").select("contact_id").eq("email", email).single()).data!.contact_id;
    };
    expect(await linkedTo(tabs[0]!.ref)).toBe(first.contactId);
    expect(await linkedTo(tabs[1]!.ref)).not.toBe(first.contactId);
    expect(await linkedTo(undefined)).toBeNull();
    // 只知道代號、沒有這個瀏覽器的 cookie，接不起來
    jar.clear();
    expect(await linkedTo(tabs[0]!.ref)).toBeNull();
  });

  it("過期的連結不能領，兩週後清掉", async () => {
    const channel = await liveChannel(a.workspaceId);
    const page = await newPage(a.workspaceId);
    await campaign(channel, { page_id: page.id });
    const calls = fakeMeta();
    const { contactId } = await comment(channel);
    vi.unstubAllGlobals();
    const [slug, token] = dmLink(calls);
    await sql((db) => db.query("update public.contact_links set created_at = now() - interval '8 days' where contact_id = $1", [contactId]));
    expect(await claimLink(admin, slug, token)).toBeNull();
    await sql((db) => db.query("update public.contact_links set created_at = now() - interval '15 days' where contact_id = $1", [contactId]));
    await purgePageLeftovers(admin);
    expect((await admin.from("contact_links").select("id").eq("contact_id", contactId!)).data).toEqual([]);
  });

  it("活動沒開的時候完全不回覆，紀錄裡寫原因；活動刪掉時，用它的回覆會停下來", async () => {
    const channel = await liveChannel(a.workspaceId);
    const page = await newPage(a.workspaceId, { status: "paused" });
    const id = await campaign(channel, { page_id: page.id });
    const calls = fakeMeta();
    expect((await comment(channel)).status).toBe("ignored");
    await admin.from("activity_pages").update({ status: "live", ends_at: new Date(Date.now() + 1500).toISOString() }).eq("id", page.id);
    await new Promise((r) => setTimeout(r, 1600));
    await comment(channel);
    expect(calls).toEqual([]);
    expect((await log(channel)).map((r) => [r.state, r.note, r.campaign?.name, r.can_retry])).toEqual([
      ["skipped", "連到的活動已經截止", "留言領取", false],
      ["skipped", "連到的活動沒有上線", "留言領取", false],
    ]);

    await admin.from("campaigns").update({ status: "paused" }).eq("id", id);
    expect((await setCampaignStatusAction(id, "active")).error).toContain("先把活動上線");
    await admin.from("campaigns").update({ status: "active" }).eq("id", id);
    expect((await admin.from("activity_pages").delete().eq("id", page.id)).error).toBeNull();
    expect((await admin.from("campaigns").select("status, page_id").eq("id", id).single()).data).toEqual({ status: "paused", page_id: null });
  });

  it("啟用中的回覆不能存成「說已經私訊、實際沒有」；暫停中的可以先存", async () => {
    const channel = await liveChannel(a.workspaceId);
    const page = await newPage(a.workspaceId);
    const id = await campaign(channel, { page_id: page.id });
    const edit: CampaignInput = {
      id, channelId: channel.id, name: "留言領取", postScope: "all", postIds: [], matchMode: "any", keywords: [], excludeKeywords: [], minMentions: 0,
      publicReplyEnabled: true, publicReplies: ["已私訊你囉"], flowId: null, pageId: null, dmText: "", oncePerUser: true, startsAt: null, endsAt: null,
    };
    expect((await saveCampaignAction(edit)).error).toContain("沒有設定私訊");
    expect((await admin.from("campaigns").select("page_id").eq("id", id).single()).data).toEqual({ page_id: page.id });
    expect(await saveCampaignAction({ ...edit, publicReplies: ["謝謝你的留言"] })).toMatchObject({ ok: true });
    await admin.from("campaigns").update({ status: "paused" }).eq("id", id);
    expect(await saveCampaignAction(edit)).toMatchObject({ ok: true });
    expect((await setCampaignStatusAction(id, "active")).error).toContain("沒有設定私訊");
  });

  it("不能連到別人工作區的活動，活動頁和流程也不能同時選", async () => {
    const channel = await liveChannel(a.workspaceId);
    const foreign = await newPage(b.workspaceId);
    const row = { workspace_id: a.workspaceId, channel_id: channel.id, name: "x", match_mode: "any" };
    expect((await a.client.from("campaigns").insert({ ...row, page_id: foreign.id })).error?.code).toBe("23503");
    const { data: flow } = await admin.from("flows").insert({ workspace_id: a.workspaceId, name: "f", definition: {} }).select("id").single();
    const page = await newPage(a.workspaceId);
    expect((await a.client.from("campaigns").insert({ ...row, page_id: page.id, flow_id: flow!.id })).error?.code).toBe("23514");
    expect((await a.client.from("campaigns").insert({ ...row, page_id: page.id })).error).toBeNull();
    expect((await a.client.from("contact_links").select("id")).error).not.toBeNull();
  });
});

describe("留言紀錄與重試", () => {
  it("私訊沒送成功：紀錄標成失敗，重試只補送私訊，不會再公開回覆一次", async () => {
    const channel = await liveChannel(a.workspaceId);
    await campaign(channel, { page_id: (await newPage(a.workspaceId)).id });
    let broken = true;
    const calls = fakeMeta((call) => (broken && call.path.endsWith("/messages") ? metaError(10, "沒有權限") : undefined));
    await comment(channel);
    const [row] = await log(channel);
    expect(row).toMatchObject({ state: "failed", public_status: "sent", private_status: "failed", private_error: "沒有權限", can_retry: true, body: "想要", post_id: "post1" });

    // 別的工作區看不到，也不能重試
    expect((await b.client.from("comment_log").select("id").eq("id", row.id)).data).toEqual([]);
    const { data: foreign } = await admin.rpc("retry_comment", { p_workspace: b.workspaceId, p_message: row.id }).single();
    expect(foreign!.result).toBe("not_found");

    broken = false;
    calls.length = 0;
    const both = await Promise.all([retryCommentAction(row.id), retryCommentAction(row.id)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(calls.map((c) => c.path.split("/").at(-1))).toEqual(["messages"]);
    expect((await log(channel))[0]).toMatchObject({ state: "done", private_status: "sent", can_retry: false });
    expect((await retryCommentAction(row.id)).error).toContain("沒有可以重試的內容");
  });

  it("活動關了以後按重試：公開回覆和私訊都不送，紀錄寫原因；重新上線後可以再試", async () => {
    const channel = await liveChannel(a.workspaceId);
    const page = await newPage(a.workspaceId);
    await campaign(channel, { page_id: page.id });
    let broken = true;
    const calls = fakeMeta(() => (broken ? metaError(10) : undefined));
    await comment(channel);
    broken = false;
    calls.length = 0;
    await admin.from("activity_pages").update({ status: "paused" }).eq("id", page.id);
    const [row] = await log(channel);
    await retryCommentAction(row.id);
    expect(calls).toEqual([]);
    expect((await log(channel))[0]).toMatchObject({ state: "failed", public_error: "連到的活動已經下線或截止，沒有送出", private_error: "連到的活動已經下線或截止，沒有送出", can_retry: true });
    await admin.from("activity_pages").update({ status: "live" }).eq("id", page.id);
    await retryCommentAction(row.id);
    expect((await log(channel))[0].state).toBe("done");
  });

  it("同一位粉絲累積很多則時，按一次重試不會超過一次執行能用的連線次數，剩下的留在佇列", async () => {
    const channel = await liveChannel(a.workspaceId);
    await campaign(channel, { once_per_user: false });
    let broken = true;
    const calls = fakeMeta(() => (broken ? metaError(10) : undefined));
    const user = fan();
    const { contactId } = await comment(channel, user);
    for (let i = 0; i < 12; i += 1) await comment(channel, user);
    await admin.from("messages").update({ status: "queued" }).eq("contact_id", contactId!).eq("direction", "out");
    await admin.from("messages").update({ status: "failed" }).eq("contact_id", contactId!).eq("direction", "out").eq("payload->>comment_id", "none");
    broken = false;
    calls.length = 0;
    const row = (await log(channel)).at(-1)!;
    await sql((db) => db.query("update public.messages set status = 'failed' where direction = 'out' and payload ->> 'comment_id' = (select external_id from public.messages where id = $1)", [row.id]));
    await retryCommentAction(row.id);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.length).toBeLessThan(13);
    const { count } = await admin.from("messages").select("id", { count: "exact", head: true }).eq("contact_id", contactId!).eq("status", "queued");
    expect(count).toBe(13 - calls.length);
  });

  it("資料庫讀不到設定時算失敗、可以重試，不會寫成「沒有符合的留言回覆」", async () => {
    const channel = await liveChannel(a.workspaceId);
    await campaign(channel, {});
    fakeMeta();
    const [eventId] = await ingestEvents(admin, parseWebhook(simulateComment(channel, fan(), { postId: "p", text: "嗨" })));
    const flaky = new Proxy(admin, {
      get: (db, key) => (key === "from" ? (table: string) => (table === "campaigns" ? { select: () => db.from("campaigns").select("no_such_column") } : db.from(table as "campaigns")) : Reflect.get(db, key).bind?.(db) ?? Reflect.get(db, key)),
    }) as typeof admin;
    expect((await processEvent(flaky, eventId)).status).toBe("failed");
    const [row] = await log(channel);
    expect(row).toMatchObject({ state: "failed", can_retry: true });
    expect(await retryCommentAction(row.id)).toMatchObject({ ok: true });
    expect((await log(channel))[0].state).toBe("done");
  });

  it("7 天從粉絲留言的時間算：晚到的舊留言不回，重試期限也不會多出來", async () => {
    const channel = await liveChannel(a.workspaceId);
    await campaign(channel, {});
    const calls = fakeMeta(() => metaError(10));
    const late = (days: number) => {
      const [event] = parseWebhook(simulateComment(channel, fan(), { postId: "p", text: "嗨" }));
      return ingestAndProcess(admin, [{ ...event, timestamp: Date.now() - days * 86_400_000 }]);
    };
    await late(8);
    expect(calls).toEqual([]);
    await late(6.9);
    expect(calls).toHaveLength(1);
    const rows = await log(channel);
    expect(rows.map((r) => r.state)).toEqual(["failed", "skipped"]);
    expect(Date.parse(rows[0].created_at)).toBeLessThan(Date.now() - 6.8 * 86_400_000);
  });

  it("連線中斷、不確定有沒有送到：公開回覆不重送，私訊可以重送", async () => {
    const channel = await liveChannel(a.workspaceId);
    await campaign(channel, { page_id: (await newPage(a.workspaceId)).id });
    let offline = true;
    const calls = fakeMeta(() => (offline ? "offline" : undefined));
    const { contactId } = await comment(channel);
    await deliverQueued(admin, contactId!);
    expect(calls.filter((c) => c.path.endsWith("/replies"))).toHaveLength(1);
    const [row] = await log(channel);
    expect(row.public_error).toContain("不確定");
    offline = false;
    calls.length = 0;
    await deliverQueued(admin, contactId!);
    expect(calls.map((c) => c.path.split("/").at(-1))).toEqual(["messages"]);
    expect((await log(channel))[0]).toMatchObject({ state: "failed", public_status: "failed", private_status: "sent", can_retry: false });
    expect((await retryCommentAction(row.id)).error).toContain("不會重送");
  });

  it("Meta 回 5xx 時可能已經送出：公開回覆不自動重送，商家也不能重試", async () => {
    const channel = await liveChannel(a.workspaceId);
    await campaign(channel, {});
    const calls = fakeMeta(() => ({ status: 500, json: { error: { code: 2, message: "暫時無法使用" } } }));
    const { contactId } = await comment(channel);
    await deliverQueued(admin, contactId!);
    expect(calls).toHaveLength(1);
    expect((await log(channel))[0]).toMatchObject({ state: "failed", can_retry: false });
  });

  it("處理到一半就失敗的留言：重試會從頭處理", async () => {
    const channel = await liveChannel(a.workspaceId);
    const id = await campaign(channel, {});
    const { data: flow } = await admin.from("flows").insert({ workspace_id: a.workspaceId, name: "壞掉的流程", definition: { nodes: "壞掉" } }).select("id").single();
    await admin.from("campaigns").update({ flow_id: flow!.id, public_reply_enabled: true }).eq("id", id);
    const calls = fakeMeta();
    const [eventId] = await ingestEvents(admin, parseWebhook(simulateComment(channel, fan(), { postId: "p", text: "嗨" })));
    const broken = await processEvent(admin, eventId, { random: () => { throw new Error("測試用的錯誤"); } });
    expect(broken.status).toBe("failed");
    const [row] = await log(channel);
    expect(row).toMatchObject({ state: "failed", can_retry: true, public_status: null });
    await admin.from("campaigns").update({ flow_id: null }).eq("id", id);
    expect(await retryCommentAction(row.id)).toMatchObject({ ok: true });
    expect(calls).toHaveLength(1);
    expect((await log(channel))[0]).toMatchObject({ state: "done", public_status: "sent" });
  });

  it("超過 7 天的不能重試；送到一半中斷的標成不確定", async () => {
    const channel = await liveChannel(a.workspaceId);
    await campaign(channel, {});
    fakeMeta(() => metaError(10));
    const { contactId } = await comment(channel);
    const [row] = await log(channel);
    await sql((db) => db.query("update public.messages set status = 'sending', sending_at = now() - interval '10 minutes' where contact_id = $1 and direction = 'out'", [contactId]));
    await deliverStale(admin);
    expect((await admin.from("messages").select("status, unsure").eq("contact_id", contactId!).eq("direction", "out")).data).toEqual([{ status: "failed", unsure: true }]);
    await sql((db) => db.query("update public.messages set created_at = now() - interval '8 days' where id = $1", [row.id]));
    expect((await retryCommentAction(row.id)).error).toContain("7 天");
  });

  it("沒有符合條件的留言也查得到，可以依狀態篩選與換頁", async () => {
    const channel = await liveChannel(a.workspaceId);
    await campaign(channel, { match_mode: "contains_any", keywords: ["+1"] });
    fakeMeta();
    await comment(channel, fan(), "好美");
    await comment(channel, fan(), "+1");
    expect((await log(channel)).map((r) => r.state).sort()).toEqual(["done", "skipped"]);
    const skipped = await listComments(a.client, a.workspaceId, "skipped", 1);
    expect(skipped.rows.every((r) => r.state === "skipped")).toBe(true);
    expect(skipped.rows.some((r) => r.body === "好美" && r.note === "沒有符合的留言自動回覆")).toBe(true);
    const beyond = await listComments(a.client, a.workspaceId, null, 50);
    expect(beyond.rows).toEqual([]);
    expect(beyond.total).toBeGreaterThan(1);
  });
});
