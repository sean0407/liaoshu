import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { drawWinnersAction } from "@/app/actions/pages";
import { fanText } from "@/i18n/fan";
import { ingestAndProcess } from "@/lib/engine/process";
import { asksForMyData, changeFanData, fanLink, loadFanData, readFanToken, requestFanLink } from "@/lib/fan-data";
import { parseWebhook } from "@/lib/meta/webhook";
import { loadProof, maskWinner } from "@/lib/pages/proof";
import { simulateMessage } from "@/lib/sim";
import type { Email } from "@/lib/email/send";
import type { Json } from "@/lib/database.types";
import { address, admin, closePage, content, join, newPage, randomIp, removeTenant, sql, submit, tenant, type Tenant } from "./helpers/db";

// 粉絲查看、更正、停止聯絡、刪除自己的資料（AC22），客戶之間的隔離（AC23），抽獎證明頁（AC32）。

const mocks = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", () => ({ requireContext: async () => mocks.ctx }));

let a: Tenant;
let b: Tenant;
beforeAll(async () => {
  [a, b] = await Promise.all([tenant("小安手作"), tenant("別家")]);
  mocks.ctx = a.ctx;
});
afterAll(async () => {
  await removeTenant(a);
  await removeTenant(b);
});
beforeEach(() => vi.stubEnv("APP_URL", "https://liaoshu.test"));
afterEach(() => vi.unstubAllEnvs());

const tokenOf = (link: string) => link.split("#")[1];
const byEmail = (email: string) => tokenOf(fanLink({ email }));
const byChat = (contact: string) => tokenOf(fanLink({ contact }));
const makeChannel = async (who: Tenant, patch: object = {}) =>
  (await admin.from("channels").insert({ workspace_id: who.workspaceId, platform: "instagram", mode: "simulated", status: "connected", external_id: `ig_${randomUUID()}`, name: "帳號", ...patch }).select("*").single()).data!;
type Channel = Awaited<ReturnType<typeof makeChannel>>;
async function say(channel: Channel, user: string, text: string) {
  await ingestAndProcess(admin, parseWebhook(simulateMessage(channel, { id: user, username: user }, { text })));
  return (await admin.from("contacts").select("*").eq("channel_id", channel.id).eq("external_user_id", user).single()).data!;
}
/** 逐表找：任何一欄還留著這些字就列出來 */
const leftovers = (needles: string[]) =>
  sql(async (db) => {
    const { rows } = await db.query<{ name: string }>("select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname in ('public', 'accounts')");
    expect(rows.length).toBeGreaterThan(25);
    const found: string[] = [];
    for (const { name } of rows) {
      const { rows: hits } = await db.query(`select 1 from ${name} t where to_jsonb(t)::text ilike any($1) limit 1`, [needles.map((n) => `%${n}%`)]);
      if (hits.length > 0) found.push(name);
    }
    return found;
  });

/** 用 Email 參加過活動，又和 IG 對話接成同一位的粉絲 */
async function known(who: Tenant, email = address()) {
  const person = await join(await newPage(who.workspaceId), email);
  const user = `ig-${randomUUID()}`;
  const contact = await say(await makeChannel(who), user, `我的地址是${user}路`);
  await admin.from("contacts").update({ person_id: person, phone: "0912000111", username: user }).eq("id", contact.id);
  return { email, person, user, contact: contact.id };
}

describe("AC22：粉絲自己處理資料", () => {
  it("用信箱證明的人看得到每個商家存了什麼，包括答案、同意內容和接在一起的對話；看不到別人的", async () => {
    const fan = await known(a);
    await join(await newPage(b.workspaceId), fan.email);
    const other = await known(a);
    const records = (await loadFanData(admin, byEmail(fan.email)))!;
    expect(records.map((r) => r.organizer).sort()).toEqual(["別家", "小安手作"].sort());
    const mine = records.find((r) => r.workspace === a.workspaceId)!;
    expect(mine).toMatchObject({
      person: true,
      points: [{ kind: "email", value: fan.email, stopped: false }],
      accounts: [{ platform: "instagram", name: `@${fan.user}`, phone: "0912000111", messages: 1 }],
      entries: [{ confirmed: true, answers: [{ question: "膚質？", answer: "油" }] }],
      messages: [{ mine: true, body: `我的地址是${fan.user}路` }],
    });
    expect(mine.entries[0].consent).toContain("我同意小安美妝");
    expect(JSON.stringify(records)).not.toContain(other.user);
  });

  it("從對話拿到的連結只看得到那一個商家", async () => {
    const fan = await known(a);
    await join(await newPage(b.workspaceId), fan.email);
    expect((await loadFanData(admin, byChat(fan.contact)))!.map((r) => r.workspace)).toEqual([a.workspaceId]);
    expect(await changeFanData(admin, byChat(fan.contact), b.workspaceId, { kind: "erase" })).toBe("done");
    expect((await loadFanData(admin, byEmail(fan.email)))!).toHaveLength(2);
  });

  it("連結過期、改過或亂填都不能用", async () => {
    const fan = await known(a);
    const old = tokenOf(fanLink({ email: fan.email }, new Date(Date.now() - 61 * 60_000)));
    const good = byEmail(fan.email);
    const middle = Math.floor(good.length / 2);
    const bad = good.slice(0, middle) + (good[middle] === "A" ? "B" : "A") + good.slice(middle + 1);
    for (const token of [old, bad, "", "x".repeat(60)]) {
      expect(readFanToken(token)).toBeNull();
      expect(await loadFanData(admin, token)).toBeNull();
      expect(await changeFanData(admin, token, a.workspaceId, { kind: "erase" })).toBe("expired");
    }
    expect(await loadFanData(admin, good)).toHaveLength(1);
  });

  it("按刪除的同時剛好確認參加：不會漏刪，請他再按一次", async () => {
    const page = await newPage(a.workspaceId);
    const { email, link } = await submit(page);
    const token = byEmail(email);
    await sql(async (holder) => {
      // 確認參加的那一邊先拿到信箱的鎖，還沒存完
      await holder.query("begin");
      await holder.query("select * from public.confirm_page_entry($1, $2)", [createHash("sha256").update(link.token).digest("hex"), page.slug]);
      const erasing = changeFanData(admin, token, a.workspaceId, { kind: "erase" });
      await sql((db) =>
        vi.waitFor(async () => {
          const { rows } = await db.query("select 1 from pg_stat_activity where wait_event_type = 'Lock' and query ilike '%fan_erase%'");
          expect(rows).toHaveLength(1);
        }, 5000),
      );
      await holder.query("commit");
      expect(await erasing).toBe("busy");
    });
    expect(await changeFanData(admin, token, a.workspaceId, { kind: "erase" })).toBe("done");
    expect(await leftovers([email])).toEqual([]);
  });

  it("刪除之後平台重送舊的訊息，不會把人建回來", async () => {
    const channel = await makeChannel(a);
    const user = `ig-${randomUUID()}`;
    const events = parseWebhook(simulateMessage(channel, { id: user, username: user }, { text: "你好" }));
    await ingestAndProcess(admin, events);
    const find = async () => (await admin.from("contacts").select("id").eq("channel_id", channel.id).eq("external_user_id", user)).data!;
    const [contact] = await find();
    expect(await changeFanData(admin, byChat(contact.id), a.workspaceId, { kind: "erase" })).toBe("done");
    await ingestAndProcess(admin, events);
    expect(await find()).toEqual([]);
    expect(await leftovers([user])).toEqual([]);
  });

  it("刪除後每一張表都查不到；別家的資料與別的粉絲不受影響", async () => {
    const fan = await known(a);
    const elsewhere = await join(await newPage(b.workspaceId), fan.email);
    const other = await known(a);
    // 還沒確認的登記、抽中的獎、待確認的草稿、存起來的回答、還沒處理的事件
    const page = await newPage(a.workspaceId);
    await submit(page, fan.email);
    await admin.rpc("save_ai_draft", { p_contact: fan.contact, p_reply_to: "m", p_question: `${fan.user}？`, p_asked_at: new Date().toISOString(), p_body: "好", p_reason: "mode", p_topic: null as unknown as string });
    const { data: contact } = await admin.from("contacts").select("channel_id, channels (external_id)").eq("id", fan.contact).single();
    await admin.from("ai_answers").insert({ workspace_id: a.workspaceId, channel_id: contact!.channel_id, contact_id: fan.contact, question: fan.user, answer: "好" });
    await admin.from("webhook_events").insert({ dedupe_key: randomUUID(), platform: "instagram", channel_external_id: contact!.channels.external_id, kind: "message", from_id: fan.user, payload: { text: fan.user } });
    // 別的對話裡有人打過同一個信箱：只清信箱
    const typed = await say(await makeChannel(a), `typed-${randomUUID()}`, "嗨");
    await admin.from("contacts").update({ email: fan.email }).eq("id", typed.id);
    expect(await leftovers([fan.user, fan.person, fan.contact])).toEqual(expect.arrayContaining(["public.contacts", "public.messages", "public.people", "public.webhook_events", "public.ai_answers", "public.ai_drafts"]));

    expect(await changeFanData(admin, byEmail(fan.email), a.workspaceId, { kind: "erase" })).toBe("done");
    expect(await leftovers([fan.user, fan.person, fan.contact])).toEqual([]);
    expect((await admin.from("contacts").select("email").eq("id", typed.id).single()).data).toEqual({ email: null });
    expect((await admin.from("contact_points").select("person_id").eq("value", fan.email)).data).toEqual([{ person_id: elsewhere }]);
    expect(await loadFanData(admin, byEmail(other.email))).toHaveLength(1);

    expect(await changeFanData(admin, byEmail(fan.email), b.workspaceId, { kind: "erase" })).toBe("done");
    expect(await leftovers([fan.email])).toEqual([]);
    expect(await loadFanData(admin, byEmail(fan.email))).toEqual([]);
  });

  it("訊息正在送出時先不刪，請他晚點再試", async () => {
    const fan = await known(a);
    const { data: message } = await admin.from("messages").insert({ workspace_id: a.workspaceId, channel_id: (await admin.from("contacts").select("channel_id").eq("id", fan.contact).single()).data!.channel_id, contact_id: fan.contact, direction: "out", kind: "dm", body: "x", source: "agent", status: "sending" }).select("id").single();
    expect(await changeFanData(admin, byEmail(fan.email), a.workspaceId, { kind: "erase" })).toBe("busy");
    expect(await loadFanData(admin, byEmail(fan.email))).toHaveLength(1);
    await admin.from("messages").update({ status: "sent" }).eq("id", message!.id);
    expect(await changeFanData(admin, byEmail(fan.email), a.workspaceId, { kind: "erase" })).toBe("done");
  });

  it("停止聯絡只影響那個商家；名字可以更正", async () => {
    const fan = await known(a);
    await join(await newPage(b.workspaceId), fan.email);
    const token = byEmail(fan.email);
    expect(await changeFanData(admin, token, a.workspaceId, { kind: "stop" })).toBe("done");
    expect(await changeFanData(admin, token, a.workspaceId, { kind: "rename", name: "  小美  " })).toBe("done");
    const records = (await loadFanData(admin, token))!;
    expect(records.find((r) => r.workspace === a.workspaceId)).toMatchObject({ name: "小美", points: [{ stopped: true }] });
    expect(records.find((r) => r.workspace === b.workspaceId)).toMatchObject({ points: [{ stopped: false }] });
    expect((await admin.from("contact_points").select("stop_reason").eq("person_id", fan.person).single()).data).toEqual({ stop_reason: "unsubscribed" });
  });

  it("只有參加過的信箱會收到連結，畫面上看不出差別；次數有上限", async () => {
    const fan = await known(a);
    const mails: Email[] = [];
    const ask = async (email: string) => {
      const result = await requestFanLink(email, "zh-TW", { db: admin, send: async (mail) => void mails.push(mail), ip: randomIp() });
      if (result.ok) await result.deliver();
      return result.ok ? "ok" : result.error;
    };
    expect(await ask(address())).toBe("ok");
    expect(mails).toEqual([]);
    expect(await ask(fan.email.toUpperCase())).toBe("ok");
    expect(mails.map((mail) => mail.to)).toEqual([fan.email]);
    expect(await loadFanData(admin, tokenOf(/\S+\/me#\S+/.exec(mails[0].text)![0]))).toHaveLength(1);
    expect(await ask("不是信箱")).toBe("invalid");
    expect([await ask(fan.email), await ask(fan.email), await ask(fan.email)]).toEqual(["ok", "ok", "tooMany"]);
  });

  it("還沒按確認信的人也查得到、刪得掉", async () => {
    const { email } = await submit(await newPage(a.workspaceId));
    expect(await loadFanData(admin, byEmail(email))).toMatchObject([{ person: false, points: [], entries: [{ confirmed: false }] }]);
    expect(await changeFanData(admin, byEmail(email), a.workspaceId, { kind: "erase" })).toBe("done");
    expect(await leftovers([email])).toEqual([]);
  });

  it("在對話裡傳「我的資料」就給連結，轉真人時也一樣；一般聊天不會誤認", async () => {
    for (const yes of ["我的資料", "我的資料。", "我要刪除我的資料", "查看我的個人資料", "My data", "delete my data!"]) expect(asksForMyData(yes), yes).toBe(true);
    for (const no of ["我的資料寄到哪裡", "我的資料有收到嗎", "資料", "請問資料怎麼填"]) expect(asksForMyData(no), no).toBe(false);
    const channel = await makeChannel(a);
    const contact = await say(channel, `u-${randomUUID()}`, "嗨");
    await admin.from("contacts").update({ needs_human: true }).eq("id", contact.id);
    await say(channel, contact.external_user_id, "我的資料");
    const { data } = await admin.from("messages").select("body, payload").eq("contact_id", contact.id).eq("direction", "out").single();
    expect(data!.body).toBe(fanText("zh-TW").mine.dm.body);
    const url = /https:\/\/liaoshu\.test\/me#[\w-]+/.exec(JSON.stringify(data!.payload))![0];
    expect(await loadFanData(admin, tokenOf(url))).toMatchObject([{ workspace: a.workspaceId, person: false, accounts: [{ platform: "instagram" }] }]);
    expect(await changeFanData(admin, tokenOf(url), a.workspaceId, { kind: "erase" })).toBe("done");
    expect(await leftovers([contact.external_user_id])).toEqual([]);
  });
});

describe("AC23：客戶之間的隔離", () => {
  it("每張表都開了資料列權限，登入的人只碰得到自己工作區的；關聯不能指到別家", async () => {
    const open = await sql(async (db) => ({
      noRls: (await db.query("select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity")).rows,
      // 檢視表要用查詢者自己的權限
      views: (await db.query("select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('v', 'm') and not coalesce(reloptions::text like '%security_invoker=true%', false)")).rows,
      loose: (await db.query("select tablename, policyname from pg_policies where schemaname = 'public' and (roles <> '{authenticated}' or coalesce(qual, with_check) !~ '^\\(?(is_member|is_workspace_admin)\\((workspace_id|id)\\)' or (cmd in ('ALL', 'UPDATE', 'INSERT') and coalesce(with_check, '') !~ '^(is_member|is_workspace_admin)\\('))")).rows,
      anonymous: (await db.query("select table_name, privilege_type from information_schema.role_table_grants where grantee in ('anonymous', 'PUBLIC') and table_schema in ('public', 'accounts')")).rows,
      // 會員改得到的關聯欄位，都要連工作區一起比對
      crossing: (
        await db.query(`
          select c.conrelid::regclass::text as from_table, c.confrelid::regclass::text as to_table, c.conname
          from pg_constraint c
          where c.contype = 'f' and c.connamespace = 'public'::regnamespace
            and exists (select 1 from pg_attribute x where x.attrelid = c.confrelid and x.attname = 'workspace_id')
            and not exists (select 1 from unnest(c.conkey) k join pg_attribute x on x.attrelid = c.conrelid and x.attnum = k where x.attname = 'workspace_id')
            and exists (
              select 1 from unnest(c.conkey) k join pg_attribute x on x.attrelid = c.conrelid and x.attnum = k
              where has_column_privilege('authenticated', c.conrelid, x.attname, 'INSERT') or has_column_privilege('authenticated', c.conrelid, x.attname, 'UPDATE')
            )`)
      ).rows,
    }));
    expect(open).toEqual({ noRls: [], views: [], loose: [], anonymous: [], crossing: [] });
  });

  it("實際用別家的身分逐表讀、改、刪，一筆都碰不到", async () => {
    await known(a);
    const tables = await sql(async (db) => (await db.query<{ t: string }>("select distinct table_name t from information_schema.columns where table_schema = 'public' and column_name = 'workspace_id' order by 1")).rows.map((r) => r.t));
    expect(tables.length).toBeGreaterThan(18);
    const filled = await sql(async (db) => {
      const counts: Record<string, number> = {};
      for (const table of tables) counts[table] = Number((await db.query(`select count(*) n from public.${table} where workspace_id = $1`, [a.workspaceId])).rows[0].n);
      return counts;
    });
    for (const table of tables) {
      const theirs = b.client.from(table as "contacts");
      expect((await theirs.select("workspace_id").eq("workspace_id", a.workspaceId)).data ?? [], `讀 ${table}`).toEqual([]);
      expect((await theirs.update({ workspace_id: a.workspaceId } as never).eq("workspace_id", a.workspaceId).select("workspace_id")).data ?? [], `改 ${table}`).toEqual([]);
      expect((await theirs.delete().eq("workspace_id", a.workspaceId).select("workspace_id")).data ?? [], `刪 ${table}`).toEqual([]);
      expect((await b.client.from(table as "contacts").insert({ workspace_id: a.workspaceId } as never)).error, `寫 ${table}`).not.toBeNull();
    }
    const after = await sql(async (db) => {
      const counts: Record<string, number> = {};
      for (const table of tables) counts[table] = Number((await db.query(`select count(*) n from public.${table} where workspace_id = $1`, [a.workspaceId])).rows[0].n);
      return counts;
    });
    expect(after).toEqual(filled);
    expect(Object.values(filled).filter(Boolean).length).toBeGreaterThan(6);
  });
});

describe("AC32：抽獎證明頁", () => {
  const drawPage = () => newPage(a.workspaceId, { title: "週年抽獎", ends_at: new Date(Date.now() + 3600_000).toISOString(), content: content({ kind: "draw", rules: "每人一次", winners: 2 }) as unknown as NonNullable<Json> });

  it("公開時間、人數、名額與遮過的得獎者；看不到完整信箱、名字和編號", async () => {
    const page = await drawPage();
    const emails = [address(), address(), address()];
    const people = [];
    for (const email of emails) people.push(await join(page, email));
    await admin.from("people").update({ display_name: "王小明本人" }).in("id", people);
    expect((await loadProof(admin, page.slug))!.rounds).toEqual([]);
    await closePage(page.id);
    const id = randomUUID();
    expect(await drawWinnersAction({ page: page.id, draw: id, after: null })).toMatchObject({ ok: true });
    expect(await drawWinnersAction({ page: page.id, draw: randomUUID(), after: id })).toMatchObject({ ok: true });

    let proof = (await loadProof(admin, page.slug))!;
    expect(proof).toMatchObject({ places: 2, rounds: [{ first: true, pool: 3, prize: "底妝教學", rules: "每人一次" }, { first: false, pool: 1 }] });
    expect(proof.rounds.map((r) => r.winners)).toEqual([["fa***@e***.test", "fa***@e***.test"], ["fa***@e***.test"]]);
    const shown = JSON.stringify(proof);
    for (const secret of [...emails, ...people, "王小明", a.workspaceId, page.id]) expect(shown).not.toContain(secret);

    // 得獎者刪除資料後，只留下「抽出過一位」
    await changeFanData(admin, byEmail(emails[0]), a.workspaceId, { kind: "erase" });
    proof = (await loadProof(admin, page.slug))!;
    expect(proof.rounds.flatMap((r) => r.winners).filter((w) => w === null)).toHaveLength(1);
  });

  it("不是抽獎、還沒上線或亂填的網址都沒有證明頁；遮罩不會透露短帳號與網域", async () => {
    expect(await loadProof(admin, (await newPage(a.workspaceId)).slug)).toBeNull();
    expect(await loadProof(admin, "nosuchpage1")).toBeNull();
    expect(await loadProof(admin, "../x")).toBeNull();
    expect(maskWinner({ email: "me@wang-family.com.tw", name: null })).toBe("m***@w***.tw");
    expect(maskWinner({ email: null, name: "王小明" })).toBe("王***");
    expect(maskWinner(null)).toBeNull();
  });

  it("參加前就說明會公開結果，也記在同意內容裡", async () => {
    const page = await drawPage();
    await submit(page);
    const { data } = await admin.from("page_entries").select("consent_text").eq("page_id", page.id).single();
    expect(data!.consent_text).toContain(fanText("zh-TW").proof.notice);
  });
});
