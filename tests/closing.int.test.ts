import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeAccount, confirmLink, hashToken, newToken, readSession, requestLink, signIn } from "@/lib/accounts";
import { eraseClosing } from "@/lib/closing";
import { ingestAndProcess } from "@/lib/engine/process";
import type { InboundEvent } from "@/lib/meta/webhook";
import { flushErased } from "@/lib/erased";
import { changeFanData, fanLink } from "@/lib/fan-data";
import { withSubrequests } from "@/lib/subrequests";
import { backupTime, continueFrom, eraseAgain, recordedSince } from "../scripts/erase-again.mjs";
import { admin, join, newPage, randomIp, removeTenant, sql, tenant, type Tenant } from "./helpers/db";
import { fakeMeta, liveChannel, metaError } from "./helpers/meta";

// AC59：商家自己刪除帳號。刪完後每一張表都找不到他的資料，別的商家不受影響。

const mails = vi.hoisted(() => [] as { to: string; subject: string }[]);
const outbox = vi.hoisted(() => ({ broken: false }));
vi.mock("@/lib/email/send", async (original) => ({ ...(await original<typeof import("@/lib/email/send")>()), mailReady: () => true, sendEmail: async (mail: { to: string; subject: string }) => {
  if (outbox.broken) throw new Error("寄信服務沒有回應");
  mails.push(mail);
} }));
const erased = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/analytics", async (original) => ({ ...(await original<typeof import("@/lib/analytics")>()), recordErased: (values: string[]) => erased.push(...values) > 0 }));

const made: Tenant[] = [];
beforeEach(() => {
  mails.length = 0;
  erased.length = 0;
  outbox.broken = false;
});
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  for (const who of made) await removeTenant(who);
});

const password = `Aa-${randomUUID()}`;

/** 有密碼、已登入，而且每一種資料都有一些的商家 */
async function merchant(name: string) {
  const who = await tenant(name);
  made.push(who);
  await sql((db) => db.query("update accounts.users set password_hash = accounts.hash_password($1) where id = $2", [password, who.userId]));
  const session = newToken();
  await sql((db) => db.query("insert into accounts.sessions (token_hash, user_id) values ($1, $2)", [hashToken(session), who.userId]));
  const page = await newPage(who.workspaceId);
  const person = await join(page);
  await join(page);
  const channel = await liveChannel(who.workspaceId);
  const contact = await admin.from("contacts").insert({ workspace_id: who.workspaceId, channel_id: channel.id, external_user_id: randomUUID(), person_id: person }).select("id").single();
  if (contact.error) throw contact.error;
  await sql((db) => db.query("insert into public.webhook_events (dedupe_key, platform, channel_external_id, kind, payload) values ($1, 'instagram', $2, 'message', '{}')", [randomUUID(), channel.external_id]));
  return { ...who, session, page, person, channel, contact: contact.data.id };
}

/** 每張表裡，內容提到這些字的有幾筆 */
const traces = (words: string[]) =>
  sql(async (db) => {
    const { rows } = await db.query<{ name: string }>("select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname in ('public', 'accounts', 'ops') and tablename <> 'erased' order by 1");
    const found: Record<string, number> = {};
    for (const { name } of rows) {
      const { rows: hits } = await db.query<{ n: number }>(`select count(*)::int as n from ${name} t where t::text like any($1)`, [words.map((word) => `%${word}%`)]);
      if (hits[0].n > 0) found[name] = hits[0].n;
    }
    return found;
  });

describe("AC59：自己刪除帳號", () => {
  it("密碼不對不會刪；確認後立刻停用、登出、不能登入，刪完後每張表都找不到，別家不變", async () => {
    const [a, b] = [await merchant("要刪的"), await merchant("別家")];
    const words = (m: typeof a) => [m.userId, m.email, m.workspaceId, m.channel.id, m.channel.external_id, m.person, m.contact, m.page.slug];
    const before = await traces(words(b));
    for (const table of ["public.workspaces", "public.people", "public.contact_points", "public.page_entries", "public.contacts", "public.channels", "public.channel_secrets", "public.webhook_events", "accounts.users", "accounts.sessions"]) expect(Object.keys(await traces(words(a))), table).toContain(table);

    expect(await closeAccount(a.session, a.userId, "wrong", admin)).toBe("bad");
    expect(await readSession(a.session, admin)).not.toBeNull();
    expect(await closeAccount(newToken(), a.userId, password, admin)).toBe("expired");

    expect(await closeAccount(a.session, a.userId, password, admin)).toBe("ok");
    expect(await readSession(a.session, admin)).toBeNull();
    expect(await signIn({ email: a.email, password }, { db: admin, ip: randomIp() })).toEqual({ result: "bad" });
    expect((await admin.from("workspaces").select("suspended_at").eq("id", a.workspaceId).single()).data!.suspended_at).not.toBeNull();

    const calls = fakeMeta();
    await eraseClosing(admin);
    expect(calls).toContainEqual(expect.objectContaining({ method: "DELETE", path: `/${a.channel.external_id}/subscribed_apps` }));
    expect(await traces(words(a))).toEqual({});
    expect(await traces(words(b))).toEqual(before);
    expect(mails.filter((mail) => mail.to === a.email).map((mail) => mail.subject)).toEqual(["你的聊熟帳號已經刪除"]);
    expect(erased).toContain(`account:${a.userId}`);

    // 再跑一次什麼都不做
    await eraseClosing(admin);
    expect(mails.filter((mail) => mail.to === a.email)).toHaveLength(1);
  });

  it("刪除途中不能用忘記密碼再進來；空的密碼也不算對", async () => {
    const who = await merchant("想再進來");
    // 直接呼叫資料庫函式，沒給密碼也要擋下
    expect((await admin.rpc("account_close", { p_session: hashToken(who.session), p_password: null as unknown as string })).data).toBe("bad");
    const link = newToken();
    const askLink = (token: string) => admin.rpc("account_new_link", { p_email: who.email, p_kind: "recovery", p_browser: null as unknown as string, p_token: hashToken(token) });
    expect((await askLink(link)).data).toBe(true);
    await closeAccount(who.session, who.userId, password, admin);
    // 之前的連結和新要的連結都不能用
    expect(await confirmLink("recovery", link, undefined, admin)).toEqual({ result: "expired" });
    const sent: unknown[] = [];
    await requestLink("recovery", { email: who.email }, { db: admin, send: async (mail) => void sent.push(mail), ip: randomIp() });
    expect(sent).toEqual([]);
    fakeMeta();
    await eraseClosing(admin);
  });

  it("連線次數不夠時分幾輪做完；同時有兩個在跑，取消訂閱與寄信都只有一次", async () => {
    const who = await merchant("很多帳號");
    for (let i = 0; i < 11; i += 1) await liveChannel(who.workspaceId);
    await closeAccount(who.session, who.userId, password, admin);
    const calls = fakeMeta();
    const again = () => sql((db) => db.query("update accounts.users set closing_claimed_at = null where id = $1", [who.userId]));
    vi.stubEnv("SUBREQUEST_LIMIT", "15");
    let rounds = 0;
    while ((await traces([who.userId]))["accounts.users"] && rounds < 10) {
      await Promise.all([withSubrequests(() => eraseClosing(admin)), withSubrequests(() => eraseClosing(admin))]);
      await again();
      rounds += 1;
    }
    vi.unstubAllEnvs();
    expect(rounds).toBeGreaterThan(1);
    expect(rounds).toBeLessThan(10);
    const paths = calls.filter((call) => call.method === "DELETE").map((call) => call.path);
    expect(paths).toHaveLength(12);
    expect(new Set(paths).size).toBe(12);
    expect(mails.filter((mail) => mail.to === who.email)).toHaveLength(1);
  });

  it("信沒寄出時只留下 Email，下一輪再寄；一直寄不出去，一天後也刪掉。一個帳號失敗不擋住其他人", async () => {
    const [first, second, third] = [await merchant("寄不出去"), await merchant("一直寄不出去"), await merchant("排在後面")];
    await sql((db) => db.query("with f as (insert into accounts.second_factors (user_id, secret_enc, enabled_at) values ($1, 'x', now()) returning user_id) insert into accounts.recovery_codes (user_id, code_hash) select user_id, 'y' from f", [first.userId]));
    for (const who of [first, second]) await closeAccount(who.session, who.userId, password, admin);
    fakeMeta();
    outbox.broken = true;
    await eraseClosing(admin);
    expect(Object.keys(await traces([first.userId, first.workspaceId, first.email]))).toEqual(["accounts.users"]);
    const { rows: left } = await sql((db) => db.query("select u.password_hash from accounts.users u where u.id = $1", [first.userId]));
    expect(left).toEqual([{ password_hash: null }]);
    await sql((db) => db.query("update accounts.users set closing_claimed_at = null, closing_at = case when id = $2 then now() - interval '25 hours' else closing_at end where id in ($1, $2)", [first.userId, second.userId]));
    await eraseClosing(admin);
    expect(await traces([second.userId, second.email])).toEqual({});

    outbox.broken = false;
    await sql((db) => db.query("update accounts.users set closing_claimed_at = null where id = $1", [first.userId]));
    // 刪不掉的人：這裡用一個會失敗的限制代替
    const stuck = await merchant("刪不掉");
    for (const who of [stuck, third]) await closeAccount(who.session, who.userId, password, admin);
    await sql((db) => db.query(`create function ops.test_stuck() returns trigger language plpgsql as $f$ begin raise exception '測試用：刪不掉'; end $f$;
      create trigger test_stuck before delete on public.workspaces for each row when (old.id = '${stuck.workspaceId}') execute function ops.test_stuck()`));
    try {
      await expect(eraseClosing(admin)).rejects.toThrow("測試用：刪不掉");
    } finally {
      await sql((db) => db.query("drop function ops.test_stuck() cascade"));
    }
    expect(mails.map((mail) => mail.to).sort()).toEqual([first.email, third.email].sort());
    expect(await traces([first.userId, third.userId, third.workspaceId])).toEqual({});
  });

  it("撤不掉社群連線也照樣刪完", async () => {
    const who = await merchant("撤不掉");
    await closeAccount(who.session, who.userId, password, admin);
    fakeMeta(() => metaError(190));
    await eraseClosing(admin);
    expect(await traces([who.userId, who.workspaceId])).toEqual({});
  });

  it("平台管理員不能在這裡刪除；沒有開始刪除的帳號刪不掉；猜太多次會停", async () => {
    const who = await merchant("管理員");
    await sql((db) => db.query("insert into public.platform_admins (user_id) values ($1)", [who.userId]));
    expect(await closeAccount(who.session, who.userId, password, admin)).toBe("admin");
    expect((await admin.rpc("account_erase", { p_user: who.userId })).data).toBe(false);
    for (let i = 0; i < 9; i += 1) await closeAccount(who.session, who.userId, "wrong", admin);
    expect(await closeAccount(who.session, who.userId, password, admin)).toBe("busy");
    expect(await readSession(who.session, admin)).not.toBeNull();
  }, 40_000);

  it("以後新增的資料表也要跟著商家一起刪除；一般使用者不能呼叫這些函式", async () => {
    await sql(async (db) => {
      const { rows } = await db.query(`
        select c.oid::regclass::text as name from pg_class c
        join pg_attribute a on a.attrelid = c.oid and a.attname = 'workspace_id' and not a.attisdropped
        where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace
          and not exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'f' and k.confdeltype = 'c' and a.attnum = any(k.conkey))`);
      expect(rows).toEqual([]);
      const allowed = await db.query("select p.proname from pg_proc p where p.proname in ('account_close', 'accounts_closing', 'account_erase') and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anonymous', p.oid, 'execute'))");
      expect(allowed.rows).toEqual([]);
    });
  });
});

describe("從備份還原後再刪一次", () => {
  it("帳號、社群帳號、粉絲與對話照編號刪除，已經不在的跳過", async () => {
    const [gone, kept] = [await merchant("還原後回來"), await merchant("沒刪過")];
    const list = [`account:${gone.userId}`, `person:${kept.person}`, `contact:${kept.contact}`, `channel:${kept.channel.id}`, `person:${randomUUID()}`, `account:${gone.userId}`];
    await sql(async (db) => {
      expect(await eraseAgain(db, [`contact:${kept.contact}`])).toBe(1);
      expect(await eraseAgain(db, list)).toBe(3);
      expect(await eraseAgain(db, list)).toBe(0);
    });
    expect(await traces([gone.userId, gone.workspaceId])).toEqual({});
    expect(await traces([kept.person, kept.contact, kept.channel.id])).toEqual({});
    expect(await traces([kept.workspaceId])).toMatchObject({ "public.workspaces": 1, "public.people": 1 });
  });

  it("備份時間看檔名；刪除紀錄讀不完整時停下來", async () => {
    expect(backupTime("/tmp/liaoshu-2026-12-23T1923Z.age").toISOString()).toBe("2026-12-23T19:23:00.000Z");
    expect(() => backupTime("backup.age")).toThrow("看不出備份的時間");
    const answer = (data: unknown[]) => vi.stubGlobal("fetch", async () => Response.json({ data }));
    const read = (last: number) => recordedSince(new Date(), last, { account: "x", token: "y" });
    const [first, second] = [{ erased: "person:a contact:b", batch: "erased-8", sampled: "1" }, { erased: "entry:c", batch: "erased-9", sampled: 1 }];
    answer([second, first, first]);
    expect(await read(7)).toEqual({ erased: ["entry:c", "person:a", "contact:b", "person:a", "contact:b"], newest: 9 });
    // 備份之前的批次有沒有讀到都沒關係；完全沒有刪除也正常
    expect((await read(8)).erased).toHaveLength(5);
    answer([]);
    expect(await read(7)).toEqual({ erased: [], newest: 7 });
    // 少了中間或開頭的一批、被抽樣、少了欄位
    for (const [last, rows] of [[7, [second]], [7, [first, { ...second, batch: "erased-10" }]], [7, [{ ...first, sampled: 2 }]], [7, [{ ...first, sampled: undefined }]], [7, [{ ...first, batch: undefined }]]] as const) {
      answer([...rows]);
      await expect(read(last)).rejects.toThrow("不完整");
    }
  });

  /** 這家商家的刪除紀錄，照實際刪除的順序 */
  const recorded = (from: number) => sql(async (db) => (await db.query<{ value: string }>("select value from ops.erased where seq > $1 order by seq", [from])).rows.map((row) => row.value));
  const last = () => sql(async (db) => Number((await db.query("select coalesce(max(seq), 0) as n from ops.erased")).rows[0].n));

  it("粉絲自己刪除時，沒確認的登記、別的對話裡的 Email 都記得到，還原後照樣清掉", async () => {
    const who = await merchant("粉絲自己刪");
    const email = `fan-${randomUUID()}@example.test`;
    const other = await admin.from("contacts").insert({ workspace_id: who.workspaceId, channel_id: who.channel.id, external_user_id: randomUUID(), email }).select("id").single();
    const { email_id: emailId } = (await admin.from("contacts").select("email_id").eq("id", other.data!.id).single()).data!;
    const person = await join(who.page, email);
    const start = await last();
    const token = fanLink({ email }).split("#")[1];
    expect(await changeFanData(admin, token, who.workspaceId, { kind: "erase" })).toBe("done");
    const list = await recorded(start);
    expect(list).toEqual(expect.arrayContaining([`person:${person}`, `email:${emailId}`]));
    expect(list.some((value) => value.startsWith("entry:"))).toBe(true);
    // 送到資料庫以外之後不會重複送
    expect(erased).toEqual(expect.arrayContaining(list));
    erased.length = 0;
    await flushErased(admin);
    expect(erased).toEqual([]);

    // 當成還原後又回來：同一個 Email 再清一次；同一則對話裡別的 Email 不能動
    const now = async () => (await admin.from("contacts").select("email").eq("id", other.data!.id).single()).data!.email;
    await admin.from("contacts").update({ email: "someone-else@example.test" }).eq("id", other.data!.id);
    expect(await sql((db) => eraseAgain(db, list))).toBe(0);
    expect(await now()).toBe("someone-else@example.test");
    await admin.from("contacts").update({ email_id: emailId }).eq("id", other.data!.id);
    expect(await sql((db) => eraseAgain(db, list))).toBe(1);
    expect(await now()).toBeNull();
  });

  it("合併過的粉絲被刪掉時，備份裡還沒合併的那一筆也要刪；只是合併、沒有刪掉的不能動", async () => {
    const who = await merchant("合併");
    const [from, into, kept] = [await join(who.page), await join(who.page), await join(who.page)];
    const start = await last();
    // 只有 LINE 的粉絲才會併進有信箱的粉絲
    await sql((db) => db.query("delete from public.contact_points where person_id = $1", [from]));
    await sql((db) => db.query("delete from public.page_entries where person_id = $1", [from]));
    expect((await sql((db) => db.query("select public.merge_people($1, $2) as ok", [from, into]))).rows).toEqual([{ ok: true }]);
    const merged = await recorded(start);
    expect(merged).toContain(`merge:${from}:${into}`);
    expect(merged).not.toContain(`person:${from}`);

    // 備份裡還是分開的兩筆
    const back = await sql((db) => db.query("insert into public.people (id, workspace_id, display_name) values ($1, $2, '還沒合併') returning id", [from, who.workspaceId]));
    expect(back.rows).toHaveLength(1);
    const alive = async () => (await admin.from("people").select("id").in("id", [from, into, kept])).data!.map((row) => row.id).sort();
    await sql((db) => eraseAgain(db, merged.filter((value) => value.startsWith("merge:"))));
    expect(await alive()).toEqual([from, into, kept].sort());
    await sql((db) => eraseAgain(db, [...merged, `person:${into}`]));
    expect(await alive()).toEqual([kept]);
  });

  it("移除社群帳號只記帳號，不逐筆記對話；很多筆時分批、批號連續，重送時內容一樣", async () => {
    const who = await merchant("移除社群帳號");
    await flushErased(admin, 100);
    const start = await last();
    await admin.from("channels").delete().eq("id", who.channel.id);
    const list = await recorded(start);
    expect(list).toContain(`channel:${who.channel.id}`);
    expect(list).not.toContain(`contact:${who.contact}`);

    const many = Array.from({ length: 250 }, () => `entry:${randomUUID()}`);
    await sql((db) => db.query("insert into ops.erased (value) select unnest($1::text[])", [many]));
    const [one, two] = await Promise.all([1, 2].map(async () => (await admin.rpc("erased_waiting", { p_batches: 20 })).data!));
    expect(one).toEqual(two);
    expect(one.flatMap((row) => row.items).filter((value) => many.includes(value))).toEqual(many);
    expect(one.map((row) => row.batch)).toEqual(one.map((_, i) => one[0].batch + i));
    expect(Math.max(...one.map((row) => row.items.length))).toBeLessThanOrEqual(100);
    expect(await flushErased(admin, 5)).toBe(one.length);
    expect(await flushErased(admin, 5)).toBe(0);

    // 還原後接著舊的批號往下編，不會重複；不會倒退
    const newest = one.at(-1)!.batch + 40;
    for (const from of [newest, 1]) await sql((db) => continueFrom(db, from));
    await sql((db) => db.query("insert into ops.erased (value) values ($1)", [many[0]]));
    expect((await admin.rpc("erased_waiting", { p_batches: 20 })).data![0].batch).toBe(newest + 1);
    await flushErased(admin, 5);
  });

  it("登入的商家自己刪活動也會記下；整個商家刪掉時只記帳號", async () => {
    const who = await merchant("刪活動");
    const page = await newPage(who.workspaceId);
    const start = await last();
    const { error } = await who.client.from("activity_pages").delete().eq("id", page.id);
    expect(error).toBeNull();
    expect(await recorded(start)).toEqual([`page:${page.id}`]);
    const next = await last();
    await closeAccount(who.session, who.userId, password, admin);
    fakeMeta();
    await eraseClosing(admin);
    const list = (await recorded(next)).filter((value) => value.includes(who.userId) || value.includes(who.person) || value.includes(who.contact));
    expect(list).toEqual([`account:${who.userId}`]);
  });
});

it("已經移除的社群帳號再送事件來，整筆刪掉，不留下傳訊息的人", async () => {
  const external = `gone_${randomUUID()}`;
  const [outcome] = await ingestAndProcess(admin, [{ kind: "message", platform: "instagram", channelExternalId: external, fromId: "someone", messageId: randomUUID(), text: "還在嗎", timestamp: Date.now() } as unknown as InboundEvent]);
  expect(outcome.reason).toBe("找不到已連結的社群帳號");
  expect((await admin.from("webhook_events").select("id").eq("channel_external_id", external)).data).toEqual([]);
});
