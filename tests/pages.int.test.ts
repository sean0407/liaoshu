import { randomUUID } from "node:crypto";
import { PostgrestClient } from "@supabase/postgrest-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { deletePageAction, savePageAction, setPageStatusAction } from "@/app/actions/pages";
import { GET as exportFans } from "@/app/app/fans/export/route";
import { fanText } from "@/i18n/fan";
import { accountMail } from "@/lib/email/account-mail";
import { MailError } from "@/lib/email/send";
import type { Database } from "@/lib/database.types";
import type { Db } from "@/lib/db/client";
import type { Email } from "@/lib/email/send";
import { confirmEntry, entryEmail, getPublicPage, listedPages, purgePageLeftovers, submitEntry, type EntryInput } from "@/lib/pages/entries";
import { freshFans, listFans, listPages } from "@/lib/pages/lists";
import { emailKey, pageContentSchema, resolveAnswers, type PageContent } from "@/lib/pages/types";
import { PLANS, weekStartIso } from "@/lib/plans";
import { ipBucket, limitKey } from "@/lib/rate-limit";
import { admin, createUser, removeUser } from "./helpers/db";

// 後台動作用測試裡指定的商家身分執行，資料庫權限照樣是真的。
const signedIn = vi.hoisted(() => ({ as: null as unknown }));
vi.mock("@/lib/auth", () => ({ requireContext: async () => signedIn.as }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

// 活動頁到粉絲名單的完整流程，對本機資料庫 執行（需要先執行 npm run setup）。寄信用假的函式接住。

const CONTENT: PageContent = pageContentSchema.parse({
  kind: "claim",
  theme: "leaf",
  organizer: "小安美妝",
  intro: "嗨",
  questions: [
    { prompt: "膚質？", options: [{ label: "油", tag: "油肌" }, { label: "乾", tag: "乾肌" }] },
    { prompt: "預算？", options: [{ label: "五百內", tag: "" }, { label: "不限", tag: "高預算" }] },
  ],
  giftName: "底妝教學",
  thanks: "折扣碼 SECRET99",
  giftUrl: "https://gift.example.com/secret",
});

type Tenant = { client: Db; userId: string; workspaceId: string };

async function tenant(): Promise<Tenant> {
  const { userId, client } = await createUser("pages");
  const ws = await client.rpc("create_workspace", { p_name: "測試" });
  if (ws.error) throw ws.error;
  await admin.from("workspaces").update({ plan: "business" }).eq("id", ws.data);
  return { client, userId, workspaceId: ws.data };
}

async function newPage(workspaceId: string, patch: Partial<Database["public"]["Tables"]["activity_pages"]["Insert"]> = {}) {
  const { data, error } = await admin
    .from("activity_pages")
    .insert({
      workspace_id: workspaceId,
      slug: randomUUID().replaceAll("-", "").slice(0, 12),
      title: "底妝活動",
      status: "live",
      content: CONTENT,
      tags: ["活動A"],
      ...patch,
    })
    .select("*")
    .single();
  if (error) throw error;
  return data;
}

let a: Tenant;
let b: Tenant;
let mails: Email[] = [];
const send = async (mail: Email) => void mails.push(mail);
const ip = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const address = () => `fan-${randomUUID().slice(0, 12)}@example.test`;
const input = (page: { slug: string; updated_at: string }, patch: Partial<EntryInput> = {}): EntryInput => ({
  slug: page.slug,
  revision: page.updated_at,
  picks: [1, 1],
  email: address(),
  consent: true,
  website: "",
  ...patch,
});
const linkOf = (mail: Email) => {
  const [, slug, token] = /\/p\/([a-z0-9]+)\/confirm#([A-Za-z0-9_-]+)/.exec(mail.text)!;
  return { slug, token };
};

async function join(page: { slug: string; updated_at: string }, email: string, picks = [1, 1]) {
  const result = await submitEntry(input(page, { email, picks }), { db: admin, send, ip: ip() });
  expect(result.ok).toBe(true);
  return confirmEntry(linkOf(mails.at(-1)!), admin);
}

const summary = async (t: Tenant, since = weekStartIso()) => {
  const { data, error } = await t.client.rpc("fan_summary", { p_workspace: t.workspaceId, p_since: since });
  if (error) throw error;
  return data as { total: number; fresh: number; sources: { pageId: string; title: string; count: number }[] };
};

beforeAll(async () => {
  [a, b] = await Promise.all([tenant(), tenant()]);
});
beforeEach(() => {
  mails = [];
});
afterAll(async () => {
  for (const t of [a, b]) {
    await admin.from("workspaces").delete().eq("id", t.workspaceId);
    await removeUser(t.userId);
  }
});

describe("搜尋引擎收錄", () => {
  const listed = async () => (await listedPages(admin)).map((p) => p.slug);

  it("預設不收錄；商家打開後才收錄，別人改不到", async () => {
    const page = await newPage(a.workspaceId);
    expect((await getPublicPage(admin, page.slug))!.listed).toBe(false);
    expect(await listed()).not.toContain(page.slug);

    const edit = { id: page.id, title: page.title, locale: "zh-TW" as const, content: CONTENT, tags: [], endsAt: null, searchListed: true };
    signedIn.as = { db: b.client, workspace: { id: b.workspaceId }, plan: PLANS.business };
    expect((await savePageAction(edit)).error).toBeTruthy();
    expect(await listed()).not.toContain(page.slug);

    signedIn.as = { db: a.client, workspace: { id: a.workspaceId }, plan: PLANS.business };
    expect(await savePageAction(edit)).toMatchObject({ ok: true });
    expect((await getPublicPage(admin, page.slug))!.listed).toBe(true);
    expect(await listed()).toContain(page.slug);

    // 舊的分頁沒有送這個欄位時，不會把設定改掉
    expect(await savePageAction({ ...edit, searchListed: undefined })).toMatchObject({ ok: true });
    expect(await listed()).toContain(page.slug);
  });

  it("草稿、暫停、過期、被停用的活動與帳號，打開了也不收錄", async () => {
    const now = new Date();
    const pages = {
      live: await newPage(b.workspaceId, { search_listed: true }),
      draft: await newPage(b.workspaceId, { search_listed: true, status: "draft" }),
      paused: await newPage(b.workspaceId, { search_listed: true, status: "paused" }),
      past: await newPage(b.workspaceId, { search_listed: true, ends_at: new Date(now.getTime() - 1000).toISOString() }),
      blocked: await newPage(b.workspaceId, { search_listed: true, status: "paused", blocked_at: now.toISOString() }),
    };
    const slugs = await listed();
    expect(Object.entries(pages).filter(([, p]) => slugs.includes(p.slug)).map(([name]) => name)).toEqual(["live"]);
    for (const name of ["paused", "past"] as const) expect((await getPublicPage(admin, pages[name].slug))!.listed, name).toBe(false);

    await admin.from("workspaces").update({ suspended_at: now.toISOString() }).eq("id", b.workspaceId);
    expect(await listed()).not.toContain(pages.live.slug);
    await admin.from("workspaces").update({ suspended_at: null }).eq("id", b.workspaceId);
  });
});

describe("純函式", () => {
  it("同一個信箱的變化寫法算同一個，其他網域不亂合併", () => {
    expect(emailKey("a.b+x@gmail.com")).toBe("ab@gmail.com");
    expect(emailKey("a.b@googlemail.com")).toBe("ab@gmail.com");
    expect(emailKey("a.b+x@outlook.com")).toBe("a.b@outlook.com");
    expect(emailKey("a.b+x@shop.com.tw")).toBe("a.b+x@shop.com.tw");
    expect(emailKey("+x@gmail.com")).toBe("+x@gmail.com");
  });

  it("會寄到同一個收件人的不同寫法算同一個信箱，變形寫法不收", () => {
    expect(entryEmail("fan@例え.jp")).toBe("fan@xn--r8jz45g.jp");
    expect(entryEmail("Fan@XN--R8JZ45G.jp")).toBe("fan@xn--r8jz45g.jp");
    expect(entryEmail("fan@gmail.com.")).toBe("fan@gmail.com");
    expect(entryEmail("first.last+tag@example.com")).toBe("first.last+tag@example.com");
    for (const bad of ['"fan"@example.com', "fan(x)@example.com", "a,b@example.com", "x>,<y@example.com", "fan@exa_mple", "fan@-", "fan@[127.0.0.1]", "fan@example.com/typo", "fan@example.com?typo", "fan@example.com#typo", "fan@example.com:25", "fan@exa%6dple.com", "fan@example..com",
      "fan@127.1", "fan@0x7f.0.0.1", "fan@3232235777", "fan@1.2.3", "fan@1.2.3.4", "fan@-example.com", "fan@example-.com", `fan@${"a".repeat(64)}.com`, ".fan@example.com", "fan.@example.com", "fan..name@example.com", "fan@xn--a.com"]) {
      expect(entryEmail(bad), bad).toBeNull();
    }
  });

  it("答案數量或編號不對就拒絕", () => {
    expect(resolveAnswers(CONTENT, [0, 1])?.tags).toEqual(["油肌", "高預算"]);
    expect(resolveAnswers(CONTENT, [0])).toBeNull();
    expect(resolveAnswers(CONTENT, [0, 5])).toBeNull();
  });

  it("禮物連結只收 http 與 https", () => {
    expect(pageContentSchema.safeParse({ ...CONTENT, giftUrl: "javascript:alert(1)" }).success).toBe(false);
    expect(pageContentSchema.safeParse({ ...CONTENT, giftUrl: "" }).success).toBe(true);
  });

  it("IPv6 換後半段位址仍算同一個來源", () => {
    expect(ipBucket("2001:db8:1:2:aaaa::1")).toBe(ipBucket("2001:0db8:1:2:bbbb:cccc:dddd:eeee"));
    expect(ipBucket("2001:db8::1")).toBe("2001:db8:0:0");
    expect(ipBucket("::ffff:1.2.3.4")).toBe("1.2.3.4");
  });

  it("本週從台北時間星期一零點開始", () => {
    expect(weekStartIso(new Date("2026-12-20T15:59:00Z"))).toBe("2026-12-13T16:00:00.000Z"); // 週日 23:59
    expect(weekStartIso(new Date("2026-12-20T16:00:00Z"))).toBe("2026-12-20T16:00:00.000Z"); // 週一 00:00
  });
});

describe("AC01 活動頁到粉絲名單", () => {
  it("驗證信箱之後才進名單，帶著標籤、答案與來源", async () => {
    const page = await newPage(a.workspaceId);
    const email = address();
    expect(await submitEntry(input(page, { email }), { db: admin, send, ip: ip() })).toEqual({ ok: true, email });

    const before = await a.client.from("contact_points").select("id").eq("value", email);
    expect(before.data).toEqual([]);

    const result = await confirmEntry(linkOf(mails[0]), admin);
    expect(result).toEqual({ ok: true, gift: { giftName: "底妝教學", thanks: "折扣碼 SECRET99", giftUrl: "https://gift.example.com/secret", again: false }, invite: null });

    const { data } = await a.client
      .from("contact_points")
      .select("verified_at, people (tags, source_page_id, page_entries (answers, consent_text))")
      .eq("value", email)
      .single();
    expect(data!.verified_at).not.toBeNull();
    expect(data!.people!.tags).toEqual(["活動A", "乾肌", "高預算"]);
    expect(data!.people!.source_page_id).toBe(page.id);
    expect(data!.people!.page_entries[0].answers).toEqual([
      { question: "膚質？", answer: "乾" },
      { question: "預算？", answer: "不限" },
    ]);
    expect(data!.people!.page_entries[0].consent_text).toContain("小安美妝");
  });

  it("公開內容不含禮物連結、領取的話與標籤", async () => {
    const page = await newPage(a.workspaceId);
    const found = await getPublicPage(admin, page.slug);
    expect(found!.open).toBe(true);
    const json = JSON.stringify(found);
    for (const secret of ["SECRET99", "gift.example.com", "乾肌", "活動A", a.workspaceId]) expect(json).not.toContain(secret);
  });

  it("草稿等於不存在；暫停、過期後不能再參加，但已寄出的連結仍可領取", async () => {
    const draft = await newPage(a.workspaceId, { status: "draft" });
    expect(await getPublicPage(admin, draft.slug)).toBeNull();
    expect(await submitEntry(input(draft), { db: admin, send, ip: ip() })).toEqual({ ok: false, error: "ended" });

    const past = await newPage(a.workspaceId, { ends_at: new Date(Date.now() - 1000).toISOString() });
    expect((await getPublicPage(admin, past.slug))!.open).toBe(false);
    expect(await submitEntry(input(past), { db: admin, send, ip: ip() })).toEqual({ ok: false, error: "ended" });

    const page = await newPage(a.workspaceId);
    await submitEntry(input(page), { db: admin, send, ip: ip() });
    await admin.from("activity_pages").update({ status: "paused" }).eq("id", page.id);
    expect((await confirmEntry(linkOf(mails.at(-1)!), admin)).ok).toBe(true);
  });

  it("沒同意、信箱錯、內容更新過都不會存也不會寄", async () => {
    const page = await newPage(a.workspaceId);
    const run = (patch: Partial<EntryInput>) => submitEntry(input(page, patch), { db: admin, send, ip: ip() });
    expect(await run({ consent: false })).toEqual({ ok: false, error: "consent" });
    expect(await run({ email: "nope" })).toEqual({ ok: false, error: "email" });
    expect(await run({ revision: "2020-01-01T00:00:00Z" })).toEqual({ ok: false, error: "stale" });
    expect(await run({ picks: [0] })).toEqual({ ok: false, error: "stale" });
    expect(mails).toEqual([]);
    const { count } = await admin.from("page_entries").select("id", { count: "exact", head: true }).eq("page_id", page.id);
    expect(count).toBe(0);
  });

  it("寄信失敗時不留下紀錄，並告訴粉絲重試", async () => {
    const page = await newPage(a.workspaceId);
    const broken = async () => {
      throw new Error("smtp down");
    };
    expect(await submitEntry(input(page), { db: admin, send: broken, ip: ip() })).toEqual({ ok: false, error: "failed" });
    const { count } = await admin.from("page_entries").select("id", { count: "exact", head: true }).eq("page_id", page.id);
    expect(count).toBe(0);
  });

  it("寄信服務故障時不扣寄信次數，恢復後同一個信箱照樣寄得到", async () => {
    const page = await newPage(a.workspaceId);
    const email = address();
    const broken = async () => {
      throw new Error("smtp down");
    };
    for (let i = 0; i < 15; i++) {
      expect(await submitEntry(input(page, { email }), { db: admin, send: broken, ip: ip() })).toEqual({ ok: false, error: "failed" });
    }
    expect((await submitEntry(input(page, { email }), { db: admin, send, ip: ip() })).ok).toBe(true);
  });

  it("收件地址被拒絕時請粉絲檢查信箱，次數照算，不能一直試", async () => {
    const page = await newPage(a.workspaceId);
    const email = address();
    const refuse = async () => {
      throw new MailError("SMTP EENVELOPE", true);
    };
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await submitEntry(input(page, { email }), { db: admin, send: refuse, ip: ip() }));
    expect(results.map((r) => !r.ok && r.error)).toEqual(["email", "email", "email", "tooMany"]);
    const { count } = await admin.from("page_entries").select("id", { count: "exact", head: true }).eq("page_id", page.id);
    expect(count).toBe(0);
  });

  it("商家額度滿了被擋下時，不會扣到粉絲自己的次數", async () => {
    const page = await newPage(a.workspaceId);
    const email = address();
    const key = `workspace:${a.workspaceId}`;
    await admin.from("rate_limits").upsert({ key, window_start: new Date().toISOString(), count: 5000 }).throwOnError();
    for (let i = 0; i < 8; i++) {
      expect(await submitEntry(input(page, { email }), { db: admin, send, ip: ip() })).toEqual({ ok: false, error: "busy" });
    }
    await admin.from("rate_limits").delete().eq("key", key).throwOnError();
    expect((await submitEntry(input(page, { email }), { db: admin, send, ip: ip() })).ok).toBe(true);
  });

  it("寄信跨過週期才失敗，不會退到新週期的次數", async () => {
    const page = await newPage(a.workspaceId);
    const key = `page:${page.id}`;
    const slow = async () => {
      // 寄送途中，這個活動的每小時次數換成新的週期，而且已經有 7 次。
      await admin.from("rate_limits").update({ window_start: new Date().toISOString(), count: 7 }).eq("key", key).throwOnError();
      throw new Error("timeout");
    };
    await submitEntry(input(page), { db: admin, send: slow, ip: ip() });
    const { data } = await admin.from("rate_limits").select("count").eq("key", key).single();
    expect(data!.count).toBe(7);
  });

  it("標籤很多的粉絲再完成新活動，新標籤一樣會貼上", async () => {
    const email = address();
    await join(await newPage(a.workspaceId), email);
    const { data: point } = await admin.from("contact_points").select("person_id").eq("value", email).single();
    const many = Array.from({ length: 60 }, (_, i) => `標籤${i}`);
    await admin.from("people").update({ tags: many }).eq("id", point!.person_id);
    await join(await newPage(a.workspaceId, { tags: ["新活動"] }), email);
    const { data: person } = await admin.from("people").select("tags").eq("id", point!.person_id).single();
    expect(person!.tags).toEqual([...many, "新活動", "乾肌", "高預算"]);
  });

  it("超過 24 小時的連結失效；亂猜的代碼不會透露任何事", async () => {
    const page = await newPage(a.workspaceId);
    const email = address();
    await submitEntry(input(page, { email }), { db: admin, send, ip: ip() });
    await admin.from("page_entries").update({ created_at: new Date(Date.now() - 25 * 3600_000).toISOString() }).eq("email", email);
    expect(await confirmEntry(linkOf(mails[0]), admin)).toEqual({ ok: false, error: "expired" });
    expect(await confirmEntry({ slug: page.slug, token: "x".repeat(43) }, admin)).toEqual({ ok: false, error: "link" });
    expect(await confirmEntry({ slug: page.slug, token: "' or 1=1" }, admin)).toEqual({ ok: false, error: "link" });
  });

  it("把驗證代碼接到別家活動的網址上不能確認，兩邊名單都不會多人", async () => {
    const [mine, other] = [await newPage(a.workspaceId), await newPage(b.workspaceId)];
    await submitEntry(input(mine), { db: admin, send, ip: ip() });
    const link = linkOf(mails[0]);
    expect(await confirmEntry({ ...link, slug: other.slug }, admin)).toEqual({ ok: false, error: "link" });
    const { count } = await admin.from("people").select("id", { count: "exact", head: true }).in("source_page_id", [mine.id, other.id]);
    expect(count).toBe(0);
    expect((await confirmEntry(link, admin)).ok).toBe(true);
  });

  it("寄信後商家換成別的禮物，已送出的粉絲仍拿到當初那一份；只修正連結時拿到修好的", async () => {
    const page = await newPage(a.workspaceId);
    const edit = (content: Partial<PageContent>) =>
      admin.from("activity_pages").update({ content: { ...CONTENT, ...content } }).eq("id", page.id).throwOnError();
    const first = await submitEntry(input(page), { db: admin, send, ip: ip() });
    expect(first.ok).toBe(true);
    const early = linkOf(mails.at(-1)!);

    await edit({ giftUrl: "https://gift.example.com/fixed" });
    expect(await confirmEntry(early, admin)).toMatchObject({ gift: { giftName: "底妝教學", giftUrl: "https://gift.example.com/fixed" } });

    await edit({ giftName: "防曬挑選表", thanks: "新的話", giftUrl: "https://gift.example.com/other" });
    const old = { giftName: "底妝教學", thanks: CONTENT.thanks, giftUrl: CONTENT.giftUrl };
    expect(await confirmEntry(early, admin)).toMatchObject({ gift: { ...old, again: true } });

    const { data: now } = await admin.from("activity_pages").select("slug, updated_at").eq("id", page.id).single().throwOnError();
    expect(await join(now!, address())).toMatchObject({ gift: { giftName: "防曬挑選表", giftUrl: "https://gift.example.com/other" } });
  });

  it("這個功能之前就送出的舊紀錄沒有記禮物，照樣領得到", async () => {
    const page = await newPage(a.workspaceId);
    await submitEntry(input(page), { db: admin, send, ip: ip() });
    await admin.from("page_entries").update({ gift: null }).eq("page_id", page.id).throwOnError();
    expect(await confirmEntry(linkOf(mails.at(-1)!), admin)).toMatchObject({ ok: true, gift: { giftName: "底妝教學" } });
  });

  it("驗證信裡的商家文字會跳脫，不能夾帶 HTML", async () => {
    const page = await newPage(a.workspaceId, {
      title: "<img src=x onerror=1>",
      content: { ...CONTENT, organizer: "A&B\r\nBcc: x@y.z" },
    });
    await submitEntry(input(page), { db: admin, send, ip: ip() });
    expect(mails[0].html).not.toContain("<img");
    expect(mails[0].html).toContain("&lt;img");
    expect(mails[0].html).toContain("A&amp;B");
    // 收件人看得出是平台代寄，商家不能冒充別的單位直接寄信
    expect(mails[0].fromName).toContain("聊熟");
    expect(mails[0].text).toContain("聊熟");
  });
});

describe("AC02 首頁數字", () => {
  it("同一人參加兩個活動、再加 LINE 只算一位；退出後不計入", async () => {
    const t = await tenant();
    try {
      const [p1, p2] = [await newPage(t.workspaceId, { title: "一" }), await newPage(t.workspaceId, { title: "二" })];
      // 每次用不同信箱，重跑測試才不會碰到每小時寄信上限
      const id = randomUUID().slice(0, 8);
      await join(p1, `dup.${id}@gmail.com`, [0, 0]);
      await join(p2, `dup${id}+2@gmail.com`, [1, 0]);
      await join(p2, address());
      expect(await summary(t)).toEqual({
        total: 2,
        fresh: 2,
        sources: [
          { pageId: p1.id, source: null, title: "一", count: 1 },
          { pageId: p2.id, source: null, title: "二", count: 1 },
        ],
      });

      const { data: point } = await admin.from("contact_points").select("person_id, value").eq("workspace_id", t.workspaceId).eq("value_key", `dup${id}@gmail.com`).single();
      expect(point!.value).toBe(`dup${id}+2@gmail.com`);
      const { data: person } = await admin.from("people").select("tags").eq("id", point!.person_id).single();
      expect(person!.tags).toEqual(["活動A", "油肌", "乾肌"]);

      await admin.from("contact_points").insert({ workspace_id: t.workspaceId, person_id: point!.person_id, kind: "line", value: "U1", value_key: "U1", verified_at: new Date().toISOString() });
      expect((await summary(t)).total).toBe(2);

      const optOut = (kind: string) => admin.from("contact_points").update({ opted_out_at: new Date().toISOString() }).eq("person_id", point!.person_id).eq("kind", kind);
      await optOut("email");
      expect((await summary(t)).total).toBe(2); // 還有 LINE
      await optOut("line");
      expect(await summary(t)).toMatchObject({ total: 1, fresh: 1 });

      expect((await summary(t, new Date(Date.now() + 1000).toISOString())).fresh).toBe(0);
    } finally {
      await admin.from("workspaces").delete().eq("id", t.workspaceId);
      await removeUser(t.userId);
    }
  });

  it("先送出、後退訂、最後才點舊的驗證信：領得到禮物，但退訂仍有效；之後重新送出才算重新同意", async () => {
    const t = await tenant();
    try {
      const [p1, p2, p3] = [await newPage(t.workspaceId), await newPage(t.workspaceId), await newPage(t.workspaceId)];
      const email = address();
      await join(p1, email);
      await submitEntry(input(p2, { email }), { db: admin, send, ip: ip() });
      const old = linkOf(mails.at(-1)!);
      const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
      await admin.from("page_entries").update({ created_at: minutesAgo(10) }).eq("page_id", p2.id);
      await admin.from("contact_points").update({ opted_out_at: minutesAgo(5) }).eq("value", email);
      expect(await confirmEntry(old, admin)).toMatchObject({ ok: true, gift: { again: false } });
      expect((await summary(t)).total).toBe(0);
      await join(p3, email);
      expect((await summary(t)).total).toBe(1);
    } finally {
      await admin.from("workspaces").delete().eq("id", t.workspaceId);
      await removeUser(t.userId);
    }
  });

  it("刪掉活動後粉絲還在，來源變成空的", async () => {
    const t = await tenant();
    try {
      const page = await newPage(t.workspaceId);
      await join(page, address());
      const { error } = await t.client.from("activity_pages").delete().eq("id", page.id);
      expect(error).toBeNull();
      expect(await summary(t)).toEqual({ total: 1, fresh: 1, sources: [{ pageId: null, source: null, title: null, count: 1 }] });
    } finally {
      await admin.from("workspaces").delete().eq("id", t.workspaceId);
      await removeUser(t.userId);
    }
  });
});

describe("AC24 重複參加與灌水", () => {
  it("同一個信箱同時確認多個連結，只成為一位粉絲、完成一次", async () => {
    const page = await newPage(a.workspaceId);
    const email = `race-${randomUUID().slice(0, 8)}@gmail.com`;
    for (let i = 0; i < 3; i++) await submitEntry(input(page, { email: email.replace("@", `+${i}@`) }), { db: admin, send, ip: ip() });
    expect(mails).toHaveLength(3);
    const results = await Promise.all(mails.map((m) => confirmEntry(linkOf(m), admin)));
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.filter((r) => r.ok && !r.gift.again)).toHaveLength(1);
    const { data } = await admin.from("page_entries").select("person_id").eq("page_id", page.id).not("confirmed_at", "is", null);
    expect(data).toHaveLength(1);
    const { count } = await admin.from("contact_points").select("id", { count: "exact", head: true }).eq("workspace_id", a.workspaceId).eq("value_key", emailKey(email));
    expect(count).toBe(1);
  });

  it("同一個信箱在同一個活動每小時最多寄 3 封，換寫法與換 IP 都一樣；被灌滿時本人仍能參加別的活動", async () => {
    const page = await newPage(a.workspaceId);
    const id = randomUUID().slice(0, 8);
    const results = [];
    for (let i = 0; i < 8; i++) results.push(await submitEntry(input(page, { email: `bomb${id}+${i}@gmail.com` }), { db: admin, send, ip: ip() }));
    expect(results.filter((r) => r.ok)).toHaveLength(3);
    expect(results.at(-1)).toEqual({ ok: false, error: "tooMany" });
    const other = await newPage(b.workspaceId);
    expect((await submitEntry(input(other, { email: `bomb${id}@gmail.com` }), { db: admin, send, ip: ip() })).ok).toBe(true);
  });

  it("換著活動寄給同一個信箱，全平台合計每小時最多 6 封、每天最多 12 封", async () => {
    const email = address();
    const key = emailKey(email);
    const rounds: number[] = [];
    for (let round = 0; round < 3; round++) {
      mails = [];
      for (let i = 0; i < 8; i++) await submitEntry(input(await newPage(a.workspaceId), { email }), { db: admin, send, ip: ip() });
      rounds.push(mails.length);
      // 讓「每小時」的次數過期，「每天」的還在
      await admin.from("rate_limits").update({ window_start: new Date(Date.now() - 3601_000).toISOString() }).eq("key", limitKey("email", key));
    }
    expect(rounds).toEqual([6, 6, 0]);
  });

  it("單一商家每天的驗證信有總量上限，不影響別的商家", async () => {
    const page = await newPage(a.workspaceId);
    const key = `workspace:${a.workspaceId}`;
    await admin.from("rate_limits").upsert({ key, window_start: new Date().toISOString(), count: 5000 });
    try {
      expect(await submitEntry(input(page), { db: admin, send, ip: ip() })).toEqual({ ok: false, error: "busy" });
      expect((await submitEntry(input(await newPage(b.workspaceId)), { db: admin, send, ip: ip() })).ok).toBe(true);
    } finally {
      await admin.from("rate_limits").delete().eq("key", key);
    }
  });

  it("同一個來源每天只能用掉單一商家的一部分額度，別的來源照樣能參加", async () => {
    const page = await newPage(a.workspaceId);
    const source = ip();
    const key = limitKey("ip-workspace", `${a.workspaceId}:${source}`);
    await admin.from("rate_limits").insert({ key, window_start: new Date().toISOString(), count: 1000 }).throwOnError();
    expect(await submitEntry(input(page), { db: admin, send, ip: source })).toEqual({ ok: false, error: "busy" });
    expect((await submitEntry(input(page), { db: admin, send, ip: ip() })).ok).toBe(true);
    expect((await submitEntry(input(await newPage(b.workspaceId)), { db: admin, send, ip: source })).ok).toBe(true);
  });

  it("同一個來源大量並行送出時，超過上限的全部擋下，也不會進名單", async () => {
    const page = await newPage(a.workspaceId);
    const source = ip();
    const results = await Promise.all(Array.from({ length: 70 }, () => submitEntry(input(page), { db: admin, send, ip: source })));
    expect(results.filter((r) => r.ok)).toHaveLength(40);
    expect(results.filter((r) => !r.ok && r.error === "busy")).toHaveLength(30);
    const { count } = await admin.from("people").select("id", { count: "exact", head: true }).eq("source_page_id", page.id);
    expect(count).toBe(0);
  });

  it("機器人填了隱藏欄位：看起來成功，實際不存不寄", async () => {
    const page = await newPage(a.workspaceId);
    expect((await submitEntry(input(page, { website: "http://spam" }), { db: admin, send, ip: ip() })).ok).toBe(true);
    expect(mails).toEqual([]);
  });

  it("沒驗證的紀錄 7 天後清掉，驗證過的保留", async () => {
    const page = await newPage(a.workspaceId);
    await join(page, address());
    await submitEntry(input(page), { db: admin, send, ip: ip() });
    await submitEntry(input(page), { db: admin, send, ip: ip() });
    const old = new Date(Date.now() - 8 * 24 * 3600_000).toISOString();
    const { data: pending } = await admin.from("page_entries").select("id").eq("page_id", page.id).is("confirmed_at", null);
    await admin.from("page_entries").update({ created_at: old }).eq("id", pending![0].id);
    expect(await purgePageLeftovers(admin)).toBeGreaterThanOrEqual(1);
    const { data } = await admin.from("page_entries").select("id, confirmed_at").eq("page_id", page.id);
    expect(data).toHaveLength(2);
  });
});

describe("客戶之間的隔離與權限", () => {
  it("別的客戶與沒登入的人都讀不到、改不到；自己也碰不到驗證代碼與狀態", async () => {
    const page = await newPage(a.workspaceId);
    const email = address();
    await join(page, email);
    await submitEntry(input(page), { db: admin, send, ip: ip() }); // 還沒驗證的
    const anon = new PostgrestClient<Database>(process.env.DATA_API_URL!); // 沒帶憑證

    for (const table of ["activity_pages", "people", "contact_points"] as const) {
      expect((await b.client.from(table).select("id").eq("workspace_id", a.workspaceId)).data).toEqual([]);
      expect((await anon.from(table).select("id")).error).not.toBeNull();
    }
    expect((await b.client.from("page_entries").select("id").eq("workspace_id", a.workspaceId)).data).toEqual([]);
    expect((await b.client.from("activity_pages").update({ title: "被改了" }).eq("id", page.id).select("id")).data).toEqual([]);
    expect((await b.client.from("activity_pages").delete().eq("id", page.id).select("id")).data).toEqual([]);
    const { data: person } = await admin.from("contact_points").select("person_id").eq("value", email).single();
    expect((await b.client.from("people").update({ tags: ["x"] }).eq("id", person!.person_id).select("id")).data).toEqual([]);
    expect((await admin.rpc("delete_person", { p_workspace: b.workspaceId, p_person: person!.person_id })).data).toBe(false);
    const foreign = await b.client.rpc("fan_summary", { p_workspace: a.workspaceId, p_since: weekStartIso() });
    expect(foreign.data).toEqual({ total: 0, fresh: 0, sources: [] });

    // 自己的工作區
    expect((await a.client.from("page_entries").select("token_hash")).error).not.toBeNull();
    expect((await a.client.from("page_entries").select("email")).error).not.toBeNull();
    expect((await a.client.from("page_entries").select("id").eq("page_id", page.id)).data).toHaveLength(1);
    expect((await a.client.from("activity_pages").update({ status: "live" }).eq("id", page.id)).error).not.toBeNull();
    expect((await a.client.from("activity_pages").update({ slug: "takenslug1" }).eq("id", page.id)).error).not.toBeNull();
    expect((await a.client.from("contact_points").update({ value: "x@y.z" }).eq("workspace_id", a.workspaceId)).error).not.toBeNull();
    expect((await a.client.from("rate_limits").select("key")).error).not.toBeNull();
    for (const call of [
      a.client.rpc("confirm_page_entry", { p_token_hash: "x", p_slug: "x" }),
      a.client.rpc("delete_person", { p_workspace: a.workspaceId, p_person: person!.person_id }),
      a.client.rpc("hit_rate_limit", { p_key: "x", p_window_seconds: 1, p_max: 1 }),
      a.client.rpc("take_rate_limits", { p_keys: ["x"], p_windows: [60], p_maxes: [1] }),
      a.client.rpc("release_rate_limits", { p_keys: ["x"], p_window_starts: [new Date().toISOString()] }),
      a.client.rpc("purge_rate_limits"),
    ]) {
      expect((await call).error).not.toBeNull();
    }
  });

  it("刪除粉絲會連未驗證的紀錄一起清掉；之後可以重新參加", async () => {
    const page = await newPage(a.workspaceId);
    const other = await newPage(a.workspaceId);
    const email = address();
    await join(page, email);
    await submitEntry(input(other, { email }), { db: admin, send, ip: ip() });
    const { data: point } = await admin.from("contact_points").select("person_id").eq("value", email).single();
    expect((await admin.rpc("delete_person", { p_workspace: a.workspaceId, p_person: point!.person_id })).data).toBe(true);
    for (const [table, column] of [["contact_points", "value"], ["page_entries", "email"]] as const) {
      const { count } = await admin.from(table).select("id", { count: "exact", head: true }).eq(column as "id", email);
      expect(count).toBe(0);
    }
    expect((await confirmEntry(linkOf(mails.at(-1)!), admin)).ok).toBe(false);
    expect((await join(page, email)).ok).toBe(true);
  });
});

describe("刪除粉絲與確認同時發生", () => {
  it("不會互相卡死，兩邊都正常結束", async () => {
    const [p1, p2] = [await newPage(a.workspaceId), await newPage(a.workspaceId)];
    const pairs = await Promise.all(
      Array.from({ length: 25 }, async () => {
        const email = address();
        const first: Email[] = [];
        const keep = async (mail: Email) => void first.push(mail);
        await submitEntry(input(p1, { email }), { db: admin, send: keep, ip: ip() });
        await confirmEntry(linkOf(first[0]), admin);
        await submitEntry(input(p2, { email }), { db: admin, send: keep, ip: ip() });
        const { data } = await admin.from("contact_points").select("person_id").eq("value", email).single();
        return { link: linkOf(first[1]), person: data!.person_id };
      }),
    );
    const results = await Promise.all(
      pairs.flatMap(({ link, person }) => [
        confirmEntry(link, admin).then(() => "ok", (err: Error) => err.message),
        admin.rpc("delete_person", { p_workspace: a.workspaceId, p_person: person }).then((r) => r.error?.message ?? "ok"),
      ]),
    );
    expect(results.filter((r) => r !== "ok")).toEqual([]);
  });
});

describe("後台的活動動作", () => {
  const as = (t: Tenant) => void (signedIn.as = { db: t.client, workspace: { id: t.workspaceId }, plan: PLANS.business });
  const statusOf = async (id: string) => (await admin.from("activity_pages").select("status").eq("id", id).maybeSingle()).data?.status;

  it("草稿不能直接變成暫停；上線與暫停可以來回切換；過期的不能上線", async () => {
    as(a);
    const page = await newPage(a.workspaceId, { status: "draft" });
    expect((await setPageStatusAction(page.id, "paused")).error).toBeTruthy();
    expect(await statusOf(page.id)).toBe("draft");
    expect((await setPageStatusAction(page.id, "live")).message).toBeTruthy();
    expect((await setPageStatusAction(page.id, "paused")).message).toBeTruthy();
    expect(await statusOf(page.id)).toBe("paused");
    await admin.from("activity_pages").update({ ends_at: "2026-01-01T00:00:00Z" }).eq("id", page.id);
    expect((await setPageStatusAction(page.id, "live")).error).toContain("截止時間");
    expect(await statusOf(page.id)).toBe("paused");
  });

  it("正式環境還沒設定寄信時不能上線，也不會改到狀態；設定好就可以", async () => {
    as(a);
    const page = await newPage(a.workspaceId, { status: "draft" });
    for (const name of ["MAILPIT_URL", "SMTP_URL", "MAIL_FROM"]) vi.stubEnv(name, "");
    vi.stubEnv("NODE_ENV", "production");
    try {
      expect((await setPageStatusAction(page.id, "live")).error).toContain("驗證信");
      vi.stubEnv("SMTP_URL", "smtps://user:pw@smtp.example.test");
      expect((await setPageStatusAction(page.id, "live")).error).toContain("驗證信");
      expect(await statusOf(page.id)).toBe("draft");
      vi.stubEnv("MAIL_FROM", "hello@example.test");
      expect((await setPageStatusAction(page.id, "live")).error).toBeFalsy();
      expect(await statusOf(page.id)).toBe("live");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("活動已經被刪掉，或是別人的活動，都回報找不到，不會顯示成功", async () => {
    const page = await newPage(a.workspaceId);
    as(b);
    const edit = { id: page.id, title: "被改了", locale: "zh-TW" as const, content: CONTENT, tags: [], endsAt: null };
    expect((await setPageStatusAction(page.id, "paused")).error).toContain("找不到");
    expect((await savePageAction(edit)).error).toContain("找不到");
    expect((await deletePageAction(page.id)).error).toContain("找不到");
    expect(await statusOf(page.id)).toBe("live");
    as(a);
    expect((await deletePageAction(page.id)).error).toBeFalsy();
    expect((await setPageStatusAction(page.id, "live")).error).toContain("找不到");
  });
});

describe("後台的活動列表與粉絲名單", () => {
  it("活動很多時分頁列出，每一個都找得到，完成人數也正確", async () => {
    const t = await tenant();
    try {
      const oldest = await newPage(t.workspaceId, { title: "最早的活動", created_at: "2026-01-01T00:00:00Z" });
      await join(oldest, address());
      const same = "2026-02-01T00:00:00Z"; // 建立時間相同時，換頁也不能重複或漏掉
      await admin.from("activity_pages").insert(
        Array.from({ length: 200 }, (_, i) => ({ workspace_id: t.workspaceId, slug: randomUUID().replaceAll("-", ""), title: `活動${i}`, content: CONTENT, created_at: same })),
      );
      const seen = new Map<string, number>();
      for (let n = 1; n <= 5; n++) {
        const { rows, total } = await listPages(t.client, t.workspaceId, n);
        expect(total).toBe(201);
        for (const row of rows) seen.set(row.id, row.fans);
      }
      expect(seen.size).toBe(201);
      expect(seen.get(oldest.id)).toBe(1);
      expect(await listPages(t.client, t.workspaceId, 6), "超出範圍也要有總數，才知道最後一頁").toEqual({ rows: [], total: 201 });
    } finally {
      await admin.from("workspaces").delete().eq("id", t.workspaceId);
      await removeUser(t.userId);
    }
  });

  it("用商家自己的權限讀得到每個活動的完成人數，也能搜尋、篩選與分頁", async () => {
    const t = await tenant();
    try {
      const [p1, p2] = [await newPage(t.workspaceId, { title: "一" }), await newPage(t.workspaceId, { title: "二", tags: ["活動B"] })];
      const id = randomUUID().slice(0, 8);
      await join(p1, `Find_${id}@example.test`, [0, 0]);
      await join(p1, `other.${id}@example.test`, [1, 0]);
      await join(p2, `third.${id}@example.test`, [1, 0]);
      await submitEntry(input(p2), { db: admin, send, ip: ip() }); // 沒驗證的不算

      const { rows: pages } = await listPages(t.client, t.workspaceId, 1);
      expect(pages.map((p) => [p.title, p.fans])).toEqual([["二", 1], ["一", 2]]);

      const all = { q: "", tag: "", from: "", page: 1 };
      const emails = async (patch: Partial<typeof all>) => {
        const { rows, total } = await listFans(t.client, t.workspaceId, { ...all, ...patch });
        expect(rows).toHaveLength(total);
        return rows.map((r) => r.contact_points[0].value.split(/[_.]/)[0].toLowerCase()).sort();
      };
      expect(await emails({})).toEqual(["find", "other", "third"]);
      expect(await emails({ q: `FIND_${id}` })).toEqual(["find"]);
      expect(await emails({ q: "%" })).toEqual([]);
      expect(await emails({ tag: "乾肌" })).toEqual(["other", "third"]);
      expect(await emails({ tag: "乾肌", from: p1.id })).toEqual(["other"]);
      expect(await listFans(t.client, t.workspaceId, { ...all, page: 9 })).toEqual({ rows: [], total: 3 });

      expect(await listPages(b.client, t.workspaceId, 1)).toEqual({ rows: [], total: 0 });
      expect((await listFans(b.client, t.workspaceId, all)).total).toBe(0);

      // 總覽的果子：這段時間加入、還能聯絡的人；別人的工作區讀不到
      const fresh = async (as: Db, since = new Date(Date.now() - 3600_000).toISOString()) => (await freshFans(as, t.workspaceId, since, 48)).map((f) => [f.name.split(/[_.]/)[0].toLowerCase(), f.title]);
      expect(await fresh(t.client)).toEqual([["third", "二"], ["other", "一"], ["find", "一"]]);
      expect(await fresh(t.client, new Date(Date.now() + 60_000).toISOString())).toEqual([]);
      expect(await fresh(b.client)).toEqual([]);
      await admin.from("contact_points").update({ opted_out_at: new Date().toISOString() }).eq("workspace_id", t.workspaceId).like("value_key", "third%");
      expect((await fresh(t.client)).map(([name]) => name)).toEqual(["other", "find"]);

      // 匯出和畫面用同一套篩選，也拿不到別人的名單
      const csv = async (as: { client: Db; workspaceId: string }, query = "") => {
        signedIn.as = { db: as.client, workspace: { id: as.workspaceId } };
        const response = await exportFans(new NextRequest(`https://x.test/app/fans/export${query}`));
        expect(response.status).toBe(200);
        return (await response.text()).trim().split("\r\n").slice(1);
      };
      const lines = await csv(t);
      expect(lines).toHaveLength(3);
      expect(lines.find((l) => l.toLowerCase().includes(`find_${id}@example.test`))).toMatch(/"可以聯絡","一",".+","一：膚質？ 油：預算？ 五百內"$/);
      expect(await csv(t, `?tag=${encodeURIComponent("乾肌")}&from=${p1.id}`)).toEqual([expect.stringContaining(`other.${id}@example.test`)]);
      expect(await csv(b)).not.toContainEqual(expect.stringContaining(id));
    } finally {
      await admin.from("workspaces").delete().eq("id", t.workspaceId);
      await removeUser(t.userId);
    }
  });
});

describe("信件", () => {
  it("每封信都設定手機縮放，字不會縮小；品牌名稱是聊熟", async () => {
    const page = await newPage(a.workspaceId);
    mails = [];
    await submitEntry(input(page), { db: admin, send, ip: ip() });
    const auth = (["email", "recovery", "exists"] as const).map((kind) => accountMail("a@example.test", { kind, link: "https://example.test" }).html);
    for (const html of [mails[0].html, ...auth]) expect(html).toContain('name="viewport" content="width=device-width');
    for (const html of auth) expect(html).toContain("聊熟");
  });
});

describe("AC25 活動頁語言", () => {
  it("英文活動頁的驗證信與同意內容都是英文", async () => {
    const page = await newPage(a.workspaceId, { locale: "en" });
    const email = address();
    await submitEntry(input(page, { email }), { db: admin, send, ip: ip() });
    expect(mails[0].subject).toBe(fanText("en").mail.subject("底妝教學"));
    const { data } = await admin.from("page_entries").select("consent_text").eq("email", email).single();
    expect(data!.consent_text).toContain("I agree that 小安美妝");
  });
});
