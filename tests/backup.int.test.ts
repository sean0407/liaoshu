import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { generateX25519Identity, identityToRecipient } from "age-encryption";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, sql, tenant, removeTenant, type Tenant } from "./helpers/db";
import { liveChannel } from "./helpers/meta";

// AC57：加密備份與還原演練。用本機資料庫備份，還原到另一個空的資料庫。

const run = promisify(execFile);
const SOURCE = "postgres://app_owner:local@127.0.0.1:55622/liaoshu";
const name = `restore_${randomUUID().slice(0, 8)}`;
const TARGET = SOURCE.replace(/liaoshu$/, name);
const connect = async <T,>(url: string, work: (db: pg.Client) => Promise<T>) => {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    return await work(db);
  } finally {
    await db.end();
  }
};
const superuser = (query: string, database = "postgres") => connect(`postgres://postgres:postgres@127.0.0.1:55622/${database}`, (db) => db.query(query));
const script = (file: string, args: string[], env: Record<string, string>) => run("node", [`scripts/${file}`, ...args], { env: { ...process.env, ...env } });

let folder: string;
let who: Tenant;
let identity: string;
let recipient: string;
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "liaoshu-backup-"));
  who = await tenant("備份測試", "free");
  identity = await generateX25519Identity();
  recipient = await identityToRecipient(identity);
  await writeFile(join(folder, "key"), identity, { mode: 0o600 });
});
afterAll(async () => {
  await removeTenant(who);
  await superuser(`drop database if exists ${name}`);
  await rm(folder, { recursive: true });
});
const files = async () => (await readdir(folder)).filter((f) => f !== "key" && f !== "wrong");

/** 誰能讀寫什麼、每張表的規則、索引、條件與觸發器。權限的排列順序不同不算差異。 */
const SHAPE = `
  select 'function ' || p.oid::regprocedure || p.prosecdef || array(select x::text from unnest(coalesce(p.proacl, acldefault('f', p.proowner))) x order by 1)::text as line from pg_proc p where p.pronamespace::regnamespace::text = any($1) and p.prolang <> (select oid from pg_language where lanname = 'c')
  union all select 'table ' || c.oid::regclass || c.relrowsecurity || array(select x::text from unnest(coalesce(c.relacl, acldefault('r', c.relowner))) x order by 1)::text from pg_class c where c.relkind = 'r' and c.relnamespace::regnamespace::text = any($1)
  union all select 'column ' || a.attrelid::regclass || a.attname || array(select x::text from unnest(a.attacl) x order by 1)::text from pg_attribute a where a.attacl is not null and a.attrelid::regclass::text !~ '^pg_'
  union all select 'policy ' || polrelid::regclass || polname || polroles::regrole[]::text || coalesce(pg_get_expr(polqual, polrelid), '') || coalesce(pg_get_expr(polwithcheck, polrelid), '') from pg_policy
  union all select 'index ' || indexdef from pg_indexes where schemaname = any($1)
  union all select 'constraint ' || conrelid::regclass || conname || pg_get_constraintdef(oid) from pg_constraint where connamespace::regnamespace::text = any($1)
  union all select 'trigger ' || pg_get_triggerdef(oid) from pg_trigger where not tgisinternal
  union all select 'schema ' || nspname || array(select x::text from unnest(coalesce(nspacl, acldefault('n', nspowner))) x order by 1)::text from pg_namespace where nspname = any($1)
  union all select 'default ' || defaclobjtype::text || defaclnamespace || array(select x::text from unnest(defaclacl) x order by 1)::text from pg_default_acl where defaclnamespace = 0 or defaclnamespace::regnamespace::text = 'public'
  order by 1`;
const shape = (url: string) => connect(url, async (db) => (await db.query(SHAPE, [["public", "accounts", "ops"]])).rows.map((r) => r.line.replace(/^default (.)\d+/, "default $1")));

describe("AC57：加密備份與還原", () => {
  it("備份檔看不到任何內容；還原到空的資料庫後，各表筆數、權限與規則都和原本一樣", async () => {
    // 備份當時還在排隊的訊息
    const channel = await liveChannel(who.workspaceId);
    const contact = await admin.from("contacts").insert({ workspace_id: who.workspaceId, channel_id: channel.id, external_user_id: randomUUID() }).select("id").single();
    const queued = await admin.from("messages").insert({ workspace_id: who.workspaceId, contact_id: contact.data!.id, channel_id: channel.id, direction: "out", kind: "dm", status: "queued", body: "還沒送" }).select("id").single();
    expect(queued.error).toBeNull();
    // 第一次處理失敗、等著重試的事件
    const failedEvent = await admin.from("webhook_events").insert({ dedupe_key: randomUUID(), platform: "instagram", channel_external_id: channel.external_id, kind: "message", payload: { text: "私訊內容" }, status: "failed", attempts: 1, error: "連線失敗" }).select("id").single();
    expect(failedEvent.error).toBeNull();

    await sql((db) => db.query("insert into accounts.sessions (token_hash, user_id) values ($1, $2)", [randomUUID(), who.userId]));

    const { stdout } = await script("backup.mjs", [folder], { DATABASE_URL: SOURCE, BACKUP_RECIPIENT: recipient });
    const [file] = await files();
    expect(await files()).toHaveLength(1);
    expect(stdout).toMatch(/^\S+\.age（\d+ KB）\n$/);
    const raw = await readFile(join(folder, file));
    expect(raw.subarray(0, 21).toString()).toBe("age-encryption.org/v1");
    for (const secret of [who.email, "備份測試", "public.people"]) expect(raw.includes(secret), secret).toBe(false);

    await superuser(`create database ${name} owner app_owner`);
    await superuser("alter schema public owner to app_owner", name);
    // 拿錯金鑰打不開，也不會動到資料庫
    await writeFile(join(folder, "wrong"), await generateX25519Identity());
    await expect(script("restore.mjs", [join(folder, file)], { DATABASE_URL: TARGET, BACKUP_IDENTITY_FILE: join(folder, "wrong") })).rejects.toThrow("no identity matched");

    const env = { DATABASE_URL: TARGET, BACKUP_IDENTITY_FILE: join(folder, "key") };
    const restored = await script("restore.mjs", [join(folder, file)], env);
    expect(restored.stdout).toContain("張表筆數一致");
    expect(restored.stdout).not.toContain("✗");
    expect(await shape(TARGET)).toEqual(await shape(SOURCE));
    const kept = await connect(TARGET, (db) => db.query("select w.name from public.workspaces w join accounts.users u on u.id = w.created_by where u.email = $1", [who.email]));
    expect(kept.rows).toEqual([{ name: "備份測試" }]);

    // 接上網站後不會把備份當時沒送完的再送一次
    const waiting = await connect(TARGET, (db) => db.query("select (select count(*)::int from public.messages where status in ('held', 'queued', 'sending')) + (select count(*)::int from public.webhook_events where status in ('pending', 'processing', 'failed')) + (select count(*)::int from public.broadcasts where status = 'sending') as n, (select status from public.messages where id = $1)", [queued.data!.id]));
    expect(waiting.rows).toEqual([{ n: 0, status: "failed" }]);
    const event = await connect(TARGET, (db) => db.query("select status, payload, error, processed_at is not null as done from public.webhook_events where id = $1", [failedEvent.data!.id]));
    expect(event.rows).toEqual([{ status: "ignored", payload: {}, error: null, done: true }]);

    // 備份之後才登出的裝置、用過的信件連結，不會重新有效
    const logins = await connect(TARGET, (db) => db.query("select (select count(*)::int from accounts.sessions) + (select count(*)::int from accounts.links) as n"));
    expect(logins.rows).toEqual([{ n: 0 }]);

    // 不會蓋掉已經有資料的資料庫
    await expect(script("restore.mjs", [join(folder, file)], env)).rejects.toThrow("已經有表格");
    await expect(script("restore.mjs", [join(folder, file)], { ...env, DATABASE_URL: SOURCE })).rejects.toThrow("已經有表格");
  });

  it("沒有公鑰就不備份；連不到資料庫時重試 3 次，不會留下檔案", async () => {
    const before = await files();
    await expect(script("backup.mjs", [folder], { DATABASE_URL: SOURCE, BACKUP_RECIPIENT: "" })).rejects.toThrow("沒有設定 BACKUP_RECIPIENT");
    await expect(script("backup.mjs", [folder], { DATABASE_URL: SOURCE.replace("liaoshu", "no_such_db"), BACKUP_RECIPIENT: recipient })).rejects.toThrow("第 3 次沒有成功");
    expect(await files()).toEqual(before);
  }, 60_000);

  it("檔案存好後才記下成功的時間", async () => {
    await script("backup.mjs", ["--done"], { DATABASE_URL: SOURCE });
    const { rows } = await sql((db) => db.query("select public.last_backup() > now() - interval '1 minute' as fresh"));
    expect(rows).toEqual([{ fresh: true }]);
  });
});
