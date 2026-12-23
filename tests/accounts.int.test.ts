import { generateKeyPairSync, randomUUID } from "node:crypto";
import { PostgrestClient } from "@supabase/postgrest-js";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAKERS } from "@/content/starters";
import { confirmLink, hashToken, newToken, passwordProblem, purgeAccounts, readSession, requestLink, setPassword, signIn, signOut, signUp } from "@/lib/accounts";
import type { Database } from "@/lib/database.types";
import { connect } from "@/lib/db/client";
import { publicKeys } from "@/lib/db/token";
import type { Email } from "@/lib/email/send";
import { admin, createUser, randomIp, removeUser, sql } from "./helpers/db";

// 註冊、驗證、登入與重設密碼，對本機資料庫執行（需要先執行 npm run setup）。寄信用假的函式接住。

let mails: Email[] = [];
const send = async (mail: Email) => void mails.push(mail);
const deps = () => ({ db: admin, send, ip: randomIp() });
const newEmail = () => `acc-${randomUUID().slice(0, 12)}@test.local`;
const newPassword = () => `Aa-${randomUUID()}`;
const tokenIn = (mail: Email) => /#type=(?:email|recovery)&token=([\w-]+)/.exec(mail.text)![1];
const user = (session: string) => readSession(session, admin);

/** 距離上一封信已經超過 1 分鐘 */
const waitAMinute = () => sql((db) => db.query("delete from public.rate_limits where key like 'account-mail-minute:%'"));

/** 註冊並在同一個瀏覽器完成驗證 */
async function register(email = newEmail(), password = newPassword()) {
  const browser = newToken();
  await signUp({ email, password, browser }, deps());
  const confirmed = await confirmLink("email", tokenIn(mails.at(-1)!), browser, admin);
  if (confirmed.result === "expired") throw new Error("驗證失敗");
  await waitAMinute();
  return { email, password, browser, session: confirmed.session };
}

const login = (email: string, password: string) => signIn({ email, password }, deps());

async function sessionOf(email: string, password: string) {
  const result = await login(email, password);
  if (result.result !== "ok") throw new Error(`登入失敗：${result.result}`);
  return result.session;
}

beforeEach(() => void (mails = []));
afterAll(() => sql((db) => db.query("delete from accounts.users where email like 'acc-%@test.local'")));

describe("註冊與驗證信箱", () => {
  it("首頁選好的活動放在驗證信的連結上，重寄也有，驗證碼不受影響", async () => {
    const [email, browser] = [newEmail(), newToken()];
    const pick = { who: "skin", kind: "draw", gift: MAKERS.skin.prizes[1] } as const;
    await signUp({ email, password: newPassword(), browser, pick }, deps());
    await waitAMinute();
    await requestLink("email", { email, browser, pick }, deps());
    expect(mails).toHaveLength(2);
    for (const mail of mails) expect(mail.text).toMatch(/&token=[\w-]{43}&make=skin-draw-1\s/);
    expect((await confirmLink("email", tokenIn(mails[1]), browser, admin)).result).toBe("verified");
  });

  it("在同一個瀏覽器完成驗證後直接登入，之後可以用密碼登入", async () => {
    const [email, password, browser] = [newEmail(), newPassword(), newToken()];
    expect(await signUp({ email, password, browser }, deps())).toBe("sent");
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe(email);
    expect(await login(email, password)).toEqual({ result: "bad" });

    const token = tokenIn(mails[0]);
    expect(mails[0].text).not.toContain("make=");
    const confirmed = await confirmLink("email", token, browser, admin);
    expect(confirmed.result).toBe("verified");
    expect(await user((confirmed as { session: string }).session)).toMatchObject({ email, canReset: false });
    expect(await confirmLink("email", token, browser, admin)).toEqual({ result: "expired" });
    expect((await login(email, password)).result).toBe("ok");
    expect((await login(email, `${password}x`)).result).toBe("bad");
  });

  it("別人先用你的信箱註冊，你完成驗證後他設的密碼不能用", async () => {
    const [email, theirs, mine] = [newEmail(), newPassword(), newPassword()];
    await signUp({ email, password: theirs, browser: newToken() }, deps());
    const confirmed = await confirmLink("email", tokenIn(mails[0]), newToken(), admin);
    expect(confirmed.result).toBe("set_password");
    expect((await login(email, theirs)).result).toBe("bad");
    const { session } = confirmed as { session: string };
    expect(await user(session)).toMatchObject({ canReset: true });
    expect(await setPassword(session, mine, admin)).toBe("ok");
    expect((await login(email, mine)).result).toBe("ok");
    expect((await login(email, theirs)).result).toBe("bad");
  });

  it("兩個瀏覽器先後註冊同一個信箱，生效的是點連結那個瀏覽器填的密碼，另一封信也跟著失效", async () => {
    const [email, first, second] = [newEmail(), newPassword(), newPassword()];
    const [browserA, browserB] = [newToken(), newToken()];
    await signUp({ email, password: first, browser: browserA }, deps());
    await waitAMinute();
    await signUp({ email, password: second, browser: browserB }, deps());
    expect((await confirmLink("email", tokenIn(mails[1]), browserB, admin)).result).toBe("verified");
    expect((await login(email, second)).result).toBe("ok");
    expect((await login(email, first)).result).toBe("bad");
    expect((await confirmLink("email", tokenIn(mails[0]), browserA, admin)).result).toBe("expired");
  });

  it("重寄的驗證信在原本的瀏覽器會保留密碼；沒有那個瀏覽器的紀錄就要重新設定", async () => {
    const [email, password, browser] = [newEmail(), newPassword(), newToken()];
    await signUp({ email, password, browser }, deps());
    await waitAMinute();
    await requestLink("email", { email, browser }, deps());
    await waitAMinute();
    await requestLink("email", { email }, deps());
    const other = await confirmLink("email", tokenIn(mails[1]), browser, admin);
    expect(other.result).toBe("verified");
    expect((await login(email, password)).result).toBe("ok");
    expect((await confirmLink("email", tokenIn(mails[2]), undefined, admin)).result).toBe("expired");
  });

  it("已經有帳號的信箱再註冊：畫面一樣，改寄「已經有帳號」，密碼不變", async () => {
    const { email, password } = await register();
    mails = [];
    expect(await signUp({ email, password: newPassword(), browser: newToken() }, deps())).toBe("sent");
    expect(mails[0].subject).toContain("已經有");
    expect(mails[0].text).not.toContain("token=");
    expect((await login(email, password)).result).toBe("ok");
  });

  it("重寄與忘記密碼遇到沒註冊的信箱：畫面一樣，但不寄信", async () => {
    expect(await requestLink("email", { email: newEmail() }, deps())).toBe("sent");
    expect(await requestLink("recovery", { email: newEmail() }, deps())).toBe("sent");
    const { email } = await register();
    mails = [];
    expect(await requestLink("email", { email }, deps())).toBe("sent"); // 已經驗證過
    expect(mails).toHaveLength(0);
  });

  it("寄信故障時，重寄與忘記密碼對有沒有註冊的信箱回一樣的結果", async () => {
    const { email } = await register();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = { ...deps(), send: async () => Promise.reject(new Error("寄不出去")) };
    expect(await requestLink("recovery", { email }, broken)).toBe("sent");
    expect(await requestLink("recovery", { email: newEmail() }, broken)).toBe("sent");
    expect(error.mock.calls.flat().join()).not.toContain(email);
    error.mockRestore();
  });

  it("過期的連結不能用；亂填的也不行", async () => {
    const [email, browser] = [newEmail(), newToken()];
    await signUp({ email, password: newPassword(), browser }, deps());
    await sql((db) => db.query("update accounts.links set expires_at = now() where token_hash = $1", [hashToken(tokenIn(mails[0]))]));
    expect((await confirmLink("email", tokenIn(mails[0]), browser, admin)).result).toBe("expired");
    expect((await confirmLink("email", newToken(), browser, admin)).result).toBe("expired");
    expect((await confirmLink("email", "x'; drop table", browser, admin)).result).toBe("expired");
  });

  it("驗證信的連結不能拿來當重設密碼的連結用", async () => {
    const browser = newToken();
    await signUp({ email: newEmail(), password: newPassword(), browser }, deps());
    expect((await confirmLink("recovery", tokenIn(mails[0]), browser, admin)).result).toBe("expired");
    expect((await confirmLink("email", tokenIn(mails[0]), browser, admin)).result).toBe("verified");
  });
});

describe("重設密碼", () => {
  it("設定新密碼後舊密碼不能用、其他裝置都登出，同一個登入不能再改一次", async () => {
    const { email, password } = await register();
    const otherDevice = await sessionOf(email, password);
    mails = [];
    await requestLink("recovery", { email }, deps());
    const confirmed = await confirmLink("recovery", tokenIn(mails[0]), undefined, admin);
    expect(confirmed.result).toBe("set_password");
    const { session } = confirmed as { session: string };

    expect(await setPassword(session, password, admin)).toBe("same");
    const next = newPassword();
    expect(await setPassword(session, next, admin)).toBe("ok");
    expect(await user(session)).toMatchObject({ email, canReset: false });
    expect(await user(otherDevice)).toBeNull();
    expect((await login(email, password)).result).toBe("bad");
    expect((await login(email, next)).result).toBe("ok");
    expect(await setPassword(session, newPassword(), admin)).toBe("expired");
  });

  it("用密碼登入的人不能不驗證就改密碼", async () => {
    const { email, password } = await register();
    expect(await setPassword(await sessionOf(email, password), newPassword(), admin)).toBe("expired");
  });

  it("同一個登入同時送出兩個新密碼，只有一個生效", async () => {
    const { email } = await register();
    mails = [];
    await requestLink("recovery", { email }, deps());
    const { session } = (await confirmLink("recovery", tokenIn(mails[0]), undefined, admin)) as { session: string };
    const results = await Promise.all([setPassword(session, newPassword(), admin), setPassword(session, newPassword(), admin)]);
    expect(results.sort()).toEqual(["expired", "ok"]);
  });

  it("還沒驗證信箱的人也可以走忘記密碼完成註冊", async () => {
    const email = newEmail();
    await signUp({ email, password: newPassword(), browser: newToken() }, deps());
    await waitAMinute();
    await requestLink("recovery", { email }, deps());
    const { session } = (await confirmLink("recovery", tokenIn(mails[1]), undefined, admin)) as { session: string };
    const password = newPassword();
    expect(await setPassword(session, password, admin)).toBe("ok");
    expect((await login(email, password)).result).toBe("ok");
  });
});

describe("登入狀態", () => {
  it("登出後立刻失效；過期後失效；常用的會自動延長", async () => {
    const { email, password, session } = await register();
    await signOut(session, admin);
    expect(await user(session)).toBeNull();

    const other = await sessionOf(email, password);
    const expiry = async (value: string) => sql((db) => db.query(`update accounts.sessions set expires_at = now() + interval '${value}' where token_hash = $1`, [hashToken(other)]));
    await expiry("1 day");
    expect(await user(other)).toMatchObject({ email });
    const { rows } = await sql((db) => db.query<{ days: number }>("select extract(day from expires_at - now())::int as days from accounts.sessions where token_hash = $1", [hashToken(other)]));
    expect(rows[0].days).toBeGreaterThanOrEqual(29);
    await expiry("-1 second");
    expect(await user(other)).toBeNull();
    expect(await user("亂填的")).toBeNull();
    expect(await readSession(undefined, admin)).toBeNull();
  });

  it("資料庫裡沒有密碼、登入憑證或連結的原文", async () => {
    const [email, password, browser] = [newEmail(), newPassword(), newToken()];
    await signUp({ email, password, browser }, deps());
    const session = (await register()).session;
    const dump = await sql(async (db) => {
      const rows = [];
      for (const table of ["users", "links", "sessions"]) rows.push((await db.query(`select * from accounts.${table}`)).rows);
      return JSON.stringify(rows);
    });
    for (const secret of [password, browser, tokenIn(mails[0]), session]) expect(dump).not.toContain(secret);
    expect(dump).toContain(hashToken(session));
  });

  it("清理會刪掉過期的登入、連結與一直沒驗證的帳號，正常的帳號不受影響", async () => {
    const kept = await register();
    const stale = newEmail();
    await signUp({ email: stale, password: newPassword(), browser: newToken() }, deps());
    await sql(async (db) => {
      await db.query("update accounts.users set created_at = now() - interval '8 days' where email = any($1)", [[stale, kept.email]]);
      await db.query("update accounts.links set expires_at = now() - interval '1 second' where user_id = (select id from accounts.users where email = $1)", [stale]);
    });
    for (let round = 0; round < 2; round++) await purgeAccounts(admin);
    const { rows } = await sql((db) => db.query("select email from accounts.users where email = any($1)", [[stale, kept.email]]));
    expect(rows).toEqual([{ email: kept.email }]);
  });
});

describe("不能被人利用", () => {
  it("拿別人的信箱先註冊再登入，看不出那個信箱有沒有帳號", async () => {
    const existing = (await register()).email;
    const answers = [];
    for (const email of [existing, newEmail()]) {
      const password = newPassword();
      answers.push([await signUp({ email, password, browser: newToken() }, deps()), await login(email, password)]);
    }
    expect(answers[0]).toEqual(answers[1]);
  });

  it("重設密碼的同時用舊密碼登入，重設完成後不會留下登入", async () => {
    const { email, password } = await register();
    const waiting = await sql(async (db) => {
      await db.query("begin");
      await db.query("update accounts.users set password_hash = accounts.hash_password('new-password') where email = $1", [email]);
      // 這時登入讀到的還是舊密碼；等它比對完、卡在鎖上，重設才完成。
      const attempt = login(email, password);
      await vi.waitFor(async () => {
        const { rows } = await sql((other) => other.query("select 1 from pg_stat_activity where wait_event_type = 'Lock' and query like '%account_sign_in%'"));
        expect(rows).toHaveLength(1);
      }, 5000);
      await db.query("delete from accounts.sessions where user_id = (select id from accounts.users where email = $1)", [email]);
      await db.query("commit");
      return attempt;
    });
    expect(waiting).toEqual({ result: "bad" });
    const { rows } = await sql((db) => db.query("select 1 from accounts.sessions s join accounts.users u on u.id = s.user_id where u.email = $1", [email]));
    expect(rows).toEqual([]);
  });

  it("別人一直替你的信箱重寄驗證信，你還是收得到重設密碼的信", async () => {
    const { email } = await register();
    const attacker = deps();
    for (let i = 0; i < 10; i++) {
      await requestLink("email", { email }, attacker);
      await requestLink("recovery", { email }, attacker);
      await waitAMinute();
    }
    mails = [];
    await requestLink("recovery", { email }, deps());
    expect(mails.map((m) => m.to)).toEqual([email]);
  });

  it("單一來源就算每次都等解除，也鎖不住別人的登入；登入成功不算次數", async () => {
    const { email, password } = await register();
    const attacker = deps();
    const skipWindow = () => sql((db) => db.query("delete from public.rate_limits where key like 'login-email-ip:%' or key like 'login-ip:%'"));
    const results = [];
    for (let round = 0; round < 4; round++) {
      for (let i = 0; i < 10; i++) results.push((await signIn({ email, password: "wrong" }, attacker)).result);
      await skipWindow();
    }
    expect(results.filter((r) => r === "bad")).toHaveLength(30);
    const owner = deps();
    for (let i = 0; i < 12; i++) expect((await signIn({ email, password }, owner)).result).toBe("ok");
  }, 30_000);
});

describe("次數限制", () => {
  it("同一個信箱 1 分鐘內只寄一封，畫面不會透露", async () => {
    const email = newEmail();
    await signUp({ email, password: newPassword(), browser: newToken() }, deps());
    expect(await signUp({ email, password: newPassword(), browser: newToken() }, deps())).toBe("sent");
    expect(await requestLink("email", { email }, deps())).toBe("sent");
    expect(mails).toHaveLength(1);
  });

  it("同一個來源一直註冊不同信箱會被擋", async () => {
    const same = deps();
    const results = [];
    for (let i = 0; i < 21; i++) results.push(await requestLink("recovery", { email: newEmail() }, same));
    expect(results.slice(0, 20)).toEqual(Array(20).fill("sent"));
    expect(results[20]).toBe("busy");
  });

  it("一直猜同一個帳號的密碼會被擋，正確的密碼也要等；其他來源不受影響", async () => {
    const { email, password } = await register();
    const same = deps();
    for (let i = 0; i < 10; i++) expect((await signIn({ email, password: "wrong" }, same)).result).toBe("bad");
    expect((await signIn({ email, password }, same)).result).toBe("busy");
    expect((await login(email, password)).result).toBe("ok");
  });
});

describe("密碼規則", () => {
  it.each(["short", "12345678", "aaaaaaaaaa", "password123", "P@ssw0rd!", "qwertyuiop", "abcdefgh", "someone", "someone@test.local", "中".repeat(25), "abc\n123456"])("擋下 %j", (value) => {
    expect(passwordProblem(value, "someone@test.local")).not.toBeNull();
  });
  it.each(["correct horse battery", "中文密碼也可以用喔", "x9-Lk2!pq", "1".repeat(8) + "abc"])("接受 %j", (value) => {
    expect(passwordProblem(value, "someone@test.local")).toBeNull();
  });
});

describe("資料庫憑證與權限", () => {
  afterEach(() => void vi.unstubAllEnvs());

  it("公開的金鑰沒有私鑰欄位", () => {
    const { keys } = publicKeys();
    expect(Object.keys(keys[0]).sort()).toEqual(["alg", "crv", "kid", "kty", "use", "x", "y"]);
  });

  it("別的金鑰簽的憑證、給別的服務的憑證、沒帶憑證都不能查", async () => {
    const url = process.env.DATA_API_URL!;
    expect((await new PostgrestClient<Database>(url).from("workspaces").select("id")).error).not.toBeNull();

    const forged = { ...generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" }), kid: publicKeys().keys[0].kid };
    vi.stubEnv("AUTH_SIGNING_KEY", JSON.stringify(forged));
    vi.resetModules();
    const { connect: forgedConnect } = await import("@/lib/db/client");
    expect((await forgedConnect({ role: "service_role" }).from("workspaces").select("id")).status).toBe(401);
  });

  it("帳號函式只有伺服器能呼叫，帳號表格不在對外的介面", async () => {
    const { userId, client } = await createUser("acc");
    try {
      const hash = hashToken(newToken());
      for (const result of [
        await client.rpc("account_session", { p_session: hash }),
        await client.rpc("account_sign_in", { p_email: "x", p_password: "x", p_session: hash }),
        await client.rpc("account_sign_up", { p_email: "x", p_password: "x", p_browser: hash, p_token: hash }),
        await client.rpc("account_new_link", { p_email: "x", p_kind: "recovery", p_browser: hash, p_token: hash }),
        await client.rpc("account_confirm", { p_kind: "email", p_token: hash, p_browser: hash, p_session: hash }),
        await client.rpc("account_set_password", { p_session: hash, p_password: "x" }),
        await client.rpc("account_sign_out", { p_session: hash }),
        await client.rpc("account_purge"),
      ]) {
        expect(result.status).toBe(403);
      }
      const hidden = connect({ role: "service_role" }) as unknown as PostgrestClient<{ accounts: { Tables: Record<string, never>; Views: Record<string, never>; Functions: Record<string, never> } }>;
      expect((await hidden.schema("accounts").from("users" as never).select("*")).error).not.toBeNull();
    } finally {
      await removeUser(userId);
    }
  });

  it("沒登入的角色沒有任何權限；登入者能呼叫的函式只有列出來的這些；每個表格都有 RLS", async () => {
    await sql(async (db) => {
      const tables = await db.query(`
        select c.relname, c.relrowsecurity or (c.relkind = 'v' and coalesce('security_invoker=true' = any (c.reloptions), false)) as rls, has_table_privilege('authenticated', c.oid, 'truncate, references, trigger') as unsafe,
          has_table_privilege('anonymous', c.oid, 'select, insert, update, delete, truncate') or has_any_column_privilege('anonymous', c.oid, 'select, insert, update') as visitor
        from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p')`);
      expect(tables.rows.length).toBeGreaterThan(15);
      expect(tables.rows.filter((r) => !r.rls || r.visitor || r.unsafe)).toEqual([]);

      const functions = await db.query<{ name: string; visitor: boolean; member: boolean; trigger: boolean }>(`
        select p.proname as name, has_function_privilege('anonymous', p.oid, 'execute') as visitor,
          has_function_privilege('authenticated', p.oid, 'execute') as member, p.prorettype = 'trigger'::regtype as trigger
        from pg_proc p where p.pronamespace = 'public'::regnamespace`);
      expect(functions.rows.filter((f) => f.visitor)).toEqual([]);
      expect([...new Set(functions.rows.filter((f) => f.member && !f.trigger).map((f) => f.name))].sort()).toMatchInlineSnapshot(`
        [
          "broadcast_audience",
          "create_workspace",
          "draw_pool",
          "fan_summary",
          "is_member",
          "is_platform_admin",
          "is_workspace_admin",
          "monthly_emails",
          "page_entry_counts",
          "page_room",
          "search_people",
          "setup_steps",
        ]
      `);

      const accounts = await db.query("select has_schema_privilege(r, 'accounts', 'usage') as usage from unnest(array['anonymous', 'authenticated', 'service_role']) r");
      expect(accounts.rows.map((r) => r.usage)).toEqual([false, false, false]);
    });
  });
});
