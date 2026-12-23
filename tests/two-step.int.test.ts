import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { closeAccount, confirmLink, hashToken, newToken, readSession, requestLink, setPassword, signIn, signOut } from "@/lib/accounts";
import { decryptSecret } from "@/lib/crypto";
import { base32, codeAt, disableTwoStep, enableTwoStep, passTwoStep, resetLoginTries, startTwoStep, stepOf, twoStepState } from "@/lib/two-step";
import type { Email } from "@/lib/email/send";
import { eraseAgain } from "../scripts/erase-again.mjs";
import { admin, createUser, randomIp, removeUser, sql } from "./helpers/db";

// AC60：兩步驟驗證。沒過第二步等於沒登入，同一個碼只能用一次，猜太多次會停。

const users: string[] = [];
afterAll(async () => {
  vi.useRealTimers();
  for (const id of users) await removeUser(id);
});

const password = `Aa-${randomUUID()}`;
const login = (email: string) => signIn({ email, password }, { db: admin, ip: randomIp() });
const resetTries = () => sql((db) => db.query("delete from public.rate_limits where key like 'two-step%' or key like 'password-check:%' or key like 'account-mail%'"));

async function member() {
  const user = await createUser("two");
  users.push(user.userId);
  await sql((db) => db.query("update accounts.users set password_hash = accounts.hash_password($1) where id = $2", [password, user.userId]));
  const signedIn = await login(user.email);
  if (signedIn.result !== "ok") throw new Error("登入失敗");
  return { ...user, session: signedIn.session };
}

/** 驗證 App：算出第 n 個區間後的碼（預設現在） */
async function appOf(userId: string) {
  const { rows } = await sql((db) => db.query<{ secret_enc: string }>("select secret_enc from accounts.second_factors where user_id = $1", [userId]));
  const key = Buffer.from(decryptSecret(rows[0].secret_enc), "base64");
  return (offset = 0) => codeAt(key, Math.floor(Date.now() / 30_000) + offset);
}
/** 讓剛用過的碼可以再試，不用真的等 30 秒 */
const nextCode = (userId: string) => sql((db) => db.query("update accounts.second_factors set last_step = 0 where user_id = $1", [userId]));

async function enabled() {
  const who = await member();
  expect((await startTwoStep(who.session, password, admin)).result).toBe("ok");
  const app = await appOf(who.userId);
  const on = await enableTwoStep(who.session, app(), admin);
  if (on.result !== "ok") throw new Error(`沒有開啟：${on.result}`);
  await nextCode(who.userId);
  return { ...who, app, codes: on.codes };
}
async function secondStep(email: string) {
  const signedIn = await login(email);
  if (signedIn.result !== "second") throw new Error(`應該要第二步：${signedIn.result}`);
  return signedIn.session;
}

/** 從重設密碼的信進來的登入，還沒過第二步 */
async function fromResetMail(email: string) {
  const mails: Email[] = [];
  await requestLink("recovery", { email }, { db: admin, send: async (mail) => void mails.push(mail), ip: randomIp() });
  const token = /#type=recovery&token=([\w-]+)/.exec(mails[0].text)![1];
  const confirmed = await confirmLink("recovery", token, undefined, admin);
  if (!("session" in confirmed)) throw new Error(confirmed.result);
  return confirmed.session;
}

describe("驗證碼的算法", () => {
  it("和 RFC 6238 的範例一樣；前後 30 秒內都接受，再遠就不行", () => {
    const secret = Buffer.from("12345678901234567890");
    // RFC 6238 附錄 B（SHA-1）的後 6 位
    for (const [seconds, code] of [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"], [20000000000, "353130"]] as const) {
      expect(codeAt(secret, Math.floor(seconds / 30))).toBe(code);
      const step = Math.floor(seconds / 30);
      expect(stepOf(secret, code, seconds * 1000)).toBe(step);
      expect(stepOf(secret, code, (seconds + 30) * 1000)).toBe(step);
      expect(stepOf(secret, code, (seconds + 90) * 1000)).toBeNull();
    }
    expect(base32(secret)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  });
});

describe("AC60：開啟與登入", () => {
  it("要密碼和第一個驗證碼才會開啟；開啟後其他裝置登出，拿到 10 組備用碼", async () => {
    const who = await member();
    const other = await login(who.email);
    expect(await startTwoStep(who.session, "wrong", admin)).toEqual({ result: "bad" });
    const started = await startTwoStep(who.session, password, admin);
    if (started.result !== "ok") throw new Error(started.result);
    expect(started.setup.link).toContain(`secret=${started.setup.secret}&issuer=`);
    expect(started.setup.qr).toContain("<svg");
    // 還沒輸入驗證碼之前不算開啟，登入不受影響
    expect((await login(who.email)).result).toBe("ok");
    expect(await enableTwoStep(who.session, "000000x", admin)).toEqual({ result: "bad" });

    const on = await enableTwoStep(who.session, (await appOf(who.userId))(), admin);
    if (on.result !== "ok") throw new Error(on.result);
    expect(new Set(on.codes).size).toBe(10);
    expect(on.codes[0]).toMatch(/^[2-9a-hjkmnp-z]{5}-[2-9a-hjkmnp-z]{5}$/);
    expect(await readSession(who.session, admin)).toMatchObject({ id: who.userId });
    expect(await readSession((other as { session: string }).session, admin)).toBeNull();
    expect(await startTwoStep(who.session, password, admin)).toEqual({ result: "on" });
    // 資料庫裡看不到密鑰與備用碼
    const { rows } = await sql((db) => db.query("select f::text || array(select c::text from accounts.recovery_codes c where c.user_id = f.user_id)::text as all from accounts.second_factors f where user_id = $1", [who.userId]));
    for (const secret of [started.setup.secret, on.codes[0], on.codes[0].replace("-", "")]) expect(rows[0].all.includes(secret)).toBe(false);
  });

  it("只有密碼不算登入：讀不到帳號、不能改密碼、不能刪帳號，10 分鐘後失效", async () => {
    const who = await enabled();
    const session = await secondStep(who.email);
    expect(await readSession(session, admin)).toBeNull();
    expect(await setPassword(session, `Bb-${randomUUID()}`, admin)).toBe("expired");
    expect(await closeAccount(session, who.userId, password, admin)).toBe("expired");
    expect(await startTwoStep(session, password, admin)).toEqual({ result: "expired" });
    expect(await disableTwoStep(session, password, who.app(), admin)).toEqual({ result: "expired" });
    const { rows } = await sql((db) => db.query("select expires_at < now() + interval '10 minutes 1 second' as short from accounts.sessions where token_hash = $1", [hashToken(session)]));
    expect(rows).toEqual([{ short: true }]);
    await sql((db) => db.query("update accounts.sessions set expires_at = now() where token_hash = $1", [hashToken(session)]));
    expect(await passTwoStep(session, who.app(), admin)).toEqual({ result: "expired" });
  });

  it("驗證碼正確才登入；同一個碼、比它舊的碼都不能再用，同時送出也只有一次算數", async () => {
    const who = await enabled();
    const [first, second, third] = [await secondStep(who.email), await secondStep(who.email), await secondStep(who.email)];
    const code = who.app();
    const results = await Promise.all([first, second].map((session) => passTwoStep(session, `${code.slice(0, 3)} ${code.slice(3)}`, admin)));
    expect(results.map((r) => r.result).sort()).toEqual(["bad", "ok"]);
    expect(await passTwoStep(third, who.app(-1), admin)).toEqual({ result: "bad" });
    expect(await passTwoStep(third, who.app(1), admin)).toEqual({ result: "ok", canReset: false });
    expect(await readSession(third, admin)).toMatchObject({ id: who.userId });
    // 已經過了就不用再過
    expect(await passTwoStep(third, who.app(1), admin)).toEqual({ result: "expired" });
  });

  it("備用碼可以代替驗證碼，每組一次；別人的備用碼不能用", async () => {
    const [who, other] = [await enabled(), await enabled()];
    const session = await secondStep(who.email);
    expect(await passTwoStep(session, other.codes[0], admin)).toEqual({ result: "bad" });
    expect((await passTwoStep(session, who.codes[0].toUpperCase().replace("-", " "), admin)).result).toBe("ok");
    expect((await twoStepState(session, admin))?.codes_left).toBe(9);
    expect(await passTwoStep(await secondStep(who.email), who.codes[0], admin)).toEqual({ result: "bad" });
  });

  it("猜錯 5 次就停，換一個登入也一樣；正確的也要等", async () => {
    const who = await enabled();
    const session = await secondStep(who.email);
    // 第 5 次寄信提醒本人：有人知道密碼
    const wrong = [];
    for (let i = 0; i < 5; i += 1) wrong.push(await passTwoStep(session, "abcdef", admin));
    expect(wrong).toEqual([...Array(4).fill({ result: "bad" }), { result: "bad", warn: who.email }]);
    expect(await passTwoStep(await secondStep(who.email), who.app(), admin)).toEqual({ result: "busy" });
    // 已經登入的裝置另外算，照樣能關閉
    expect((await disableTwoStep(who.session, password, who.app(), admin)).result).toBe("ok");
  });

  it("一天最多 30 次；提醒信一天只有一封", async () => {
    const who = await enabled();
    const session = await secondStep(who.email);
    const results: { result: string; warn?: string }[] = [];
    for (let i = 0; i < 31; i += 1) {
      // 每 15 分鐘的次數重新開始
      if (i % 5 === 0) await sql((db) => db.query("delete from public.rate_limits where key like 'two-step:%'"));
      results.push(await passTwoStep(session, "abcdef", admin));
    }
    expect(results.filter((r) => r.warn)).toHaveLength(1);
    expect(results.at(-2)).toEqual({ result: "bad" });
    expect(results.at(-1)).toEqual({ result: "busy_day" });
  });

  it("別人知道密碼、把次數用完時，本人還是能從重設密碼的信進來，換掉密碼", async () => {
    const who = await enabled();
    const attacker = await secondStep(who.email);
    for (let i = 0; i < 5; i += 1) await passTwoStep(attacker, "abcdef", admin);
    expect(await passTwoStep(attacker, who.app(), admin)).toEqual({ result: "busy" });
    const mine = await fromResetMail(who.email);
    expect(await passTwoStep(mine, who.app(), admin)).toEqual({ result: "ok", canReset: true });
    expect(await setPassword(mine, `Dd-${randomUUID()}`, admin)).toBe("ok");
    expect(await twoStepState(attacker, admin)).toBeNull();
    expect((await login(who.email)).result).toBe("bad");
    // 換掉密碼後，別的裝置馬上登入得進來，不用等次數重新開始
    await sql((db) => db.query("update accounts.users set password_hash = accounts.hash_password($1) where id = $2", [password, who.userId]));
    await nextCode(who.userId);
    const other = await secondStep(who.email);
    expect(await passTwoStep(other, who.app(), admin)).toEqual({ result: "busy" });
    await resetLoginTries(who.userId, admin);
    expect((await passTwoStep(other, who.app(), admin)).result).toBe("ok");
  });

  it("別的裝置正在重設密碼時，被登出的裝置不能完成開啟；設定到一半的密鑰也作廢", async () => {
    const who = await member();
    expect((await startTwoStep(who.session, password, admin)).result).toBe("ok");
    const code = (await appOf(who.userId))();
    let late: ReturnType<typeof enableTwoStep>;
    await sql(async (db) => {
      await db.query("begin");
      await db.query("select 1 from accounts.users where id = $1 for update", [who.userId]);
      late = enableTwoStep(who.session, code, admin);
      // 等它真的卡在鎖上，再把它登出
      await vi.waitFor(async () => expect((await db.query("select 1 from pg_locks where not granted")).rowCount).toBeGreaterThan(0), 5000);
      await db.query("delete from accounts.sessions where user_id = $1", [who.userId]);
      await db.query("commit");
    });
    expect(await late!).toEqual({ result: "expired" });
    expect(await startTwoStep(who.session, password, admin)).toEqual({ result: "expired" });

    const reset = await fromResetMail(who.email);
    expect(await setPassword(reset, `Ee-${randomUUID()}`, admin)).toBe("ok");
    expect(await twoStepState(reset, admin)).toMatchObject({ enabled: false, secret_enc: null });
  });

  it("用重設密碼信進來，也要過第二步才能設定新密碼", async () => {
    const who = await enabled();
    const session = await fromResetMail(who.email);
    const next = `Cc-${randomUUID()}`;
    expect(await setPassword(session, next, admin)).toBe("expired");
    expect(await passTwoStep(session, who.app(), admin)).toEqual({ result: "ok", canReset: true });
    expect(await setPassword(session, next, admin)).toBe("ok");
  });

  it("關閉要密碼加驗證碼，密碼錯時不會用掉驗證碼；關閉後備用碼失效、只用密碼登入", async () => {
    const who = await enabled();
    const code = who.app();
    expect(await disableTwoStep(who.session, "wrong", code, admin)).toEqual({ result: "bad" });
    expect(await disableTwoStep(who.session, password, "123", admin)).toEqual({ result: "bad" });
    expect(await disableTwoStep(who.session, password, code, admin)).toMatchObject({ result: "ok" });
    expect((await login(who.email)).result).toBe("ok");
    const { rows } = await sql((db) => db.query("select count(*)::int as n from accounts.recovery_codes where user_id = $1", [who.userId]));
    expect(rows).toEqual([{ n: 0 }]);
  });

  it("還沒過第二步也能登出；帳號連同密鑰一起刪除", async () => {
    const who = await enabled();
    const session = await secondStep(who.email);
    await signOut(session, admin);
    expect(await twoStepState(session, admin)).toBeNull();
    expect(await twoStepState(newToken(), admin)).toBeNull();
    await removeUser(who.userId);
    const { rows } = await sql((db) => db.query("select count(*)::int as n from accounts.second_factors where user_id = $1", [who.userId]));
    expect(rows).toEqual([{ n: 0 }]);
    await resetTries();
  });
});

describe("AC60：平台管理員", () => {
  it("沒開啟就進不去；設定到一半也不算；開啟後才可以", async () => {
    const who = await member();
    const state = async () => (await admin.rpc("platform_admin_state", { p_user: who.userId })).data;
    expect(await state()).toBe("none");
    await admin.from("platform_admins").insert({ user_id: who.userId });
    expect(await state()).toBe("two_step");
    await startTwoStep(who.session, password, admin);
    expect(await state()).toBe("two_step");
    expect((await enableTwoStep(who.session, (await appOf(who.userId))(), admin)).result).toBe("ok");
    expect(await state()).toBe("ok");
    expect((await who.client.rpc("platform_admin_state", { p_user: who.userId })).error).not.toBeNull();
  });
});

describe("從備份還原", () => {
  const recorded = (from: number) => sql(async (db) => (await db.query<{ value: string }>("select value from ops.erased where seq > $1 order by seq", [from])).rows.map((row) => row.value));
  const last = () => sql(async (db) => Number((await db.query("select coalesce(max(seq), 0) as n from ops.erased")).rows[0].n));

  it("備份之後用掉的備用碼，還原後還是不能用", async () => {
    const who = await enabled();
    const start = await last();
    expect((await passTwoStep(await secondStep(who.email), who.codes[0], admin)).result).toBe("ok");
    const list = (await recorded(start)).filter((value) => value.startsWith("code:"));
    expect(list.length).toBeGreaterThan(0);
    // 當成還原：備用碼回到沒用過
    await sql((db) => db.query("update accounts.recovery_codes set used_at = null where user_id = $1", [who.userId]));
    expect(await sql((db) => eraseAgain(db, list))).toBeGreaterThan(0);
    expect(await passTwoStep(await secondStep(who.email), who.codes[0], admin)).toEqual({ result: "bad" });
    expect((await passTwoStep(await secondStep(who.email), who.codes[1], admin)).result).toBe("ok");
  });

  it("備份之後開啟、關閉過兩步驟驗證或換過密碼的帳號，舊密碼不能再登入；只換密碼時第二步照舊", async () => {
    const start = await last();
    const [on, off, removed, changed, same] = [await enabled(), await enabled(), await enabled(), await enabled(), await member()];
    const before = await last();
    await disableTwoStep(off.session, password, off.app(), admin);
    // 手機和備用碼都不見時，管理員照 README 手動刪除
    await sql((db) => db.query("delete from accounts.second_factors where user_id = $1", [removed.userId]));
    const reset = await fromResetMail(changed.email);
    expect((await passTwoStep(reset, changed.app(), admin)).result).toBe("ok");
    expect(await setPassword(reset, `Ff-${randomUUID()}`, admin)).toBe("ok");
    const mine = async (from: number) => (await recorded(from)).filter((value) => [on, off, removed, changed, same].some((who) => value.includes(who.userId)));
    expect((await mine(start)).slice(0, 4)).toEqual([on, off, removed, changed].map((who) => `factor:${who.userId}`));
    expect(await mine(before)).toEqual([`factor:${off.userId}`, `factor:${removed.userId}`, `password:${changed.userId}`]);

    // 當成還原到 before 之前、changed 已經開啟之後：off 和 removed 又有兩步驟驗證，changed 回到舊密碼
    const list = [`factor:${on.userId}`, ...(await mine(before))];
    for (const who of [on, off, removed, changed]) await sql((db) => db.query("update accounts.users set password_hash = accounts.hash_password($1) where id = $2", [password, who.userId]));
    expect(await sql((db) => eraseAgain(db, list))).toBe(4);
    expect(await sql((db) => eraseAgain(db, list))).toBe(0);
    for (const who of [on, off, removed, changed]) expect((await login(who.email)).result).toBe("bad");
    expect((await login(same.email)).result).toBe("ok");
    expect(await setPassword(await fromResetMail(on.email), password, admin)).toBe("ok");
    expect((await login(on.email)).result).toBe("ok");
    // 只換過密碼的人，從信件進來還是要過第二步
    await resetTries();
    const again = await fromResetMail(changed.email);
    expect(await setPassword(again, password, admin)).toBe("expired");
    await nextCode(changed.userId);
    expect(await passTwoStep(again, changed.app(), admin)).toEqual({ result: "ok", canReset: true });
  });
});
