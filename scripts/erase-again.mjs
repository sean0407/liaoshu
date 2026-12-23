// 從備份還原後執行：把備份之後才刪除的帳號與粉絲再刪一次；備份之後換過密碼，或開啟、關閉過兩步驟驗證的帳號，要重設密碼才能登入。
//   DATABASE_URL=… CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_ANALYTICS_TOKEN=… [OLD_DATABASE_URL=…] node scripts/erase-again.mjs <備份檔>
// 備份的時間看檔名。紀錄由網站寫在 Cloudflare Analytics Engine（src/lib/erased.ts），保留 3 個月。
// 舊的資料庫還讀得到時加上 OLD_DATABASE_URL，連還沒送出去的紀錄也一起照做。
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

/** 檔名是 liaoshu-2026-12-23T1923Z.age */
export function backupTime(file) {
  const [, day, hour, minute] = /(\d{4}-\d\d-\d\d)T(\d\d)(\d\d)Z\.age$/.exec(basename(file)) ?? [];
  if (!day) throw new Error("看不出備份的時間，請用原本的檔名");
  return new Date(`${day}T${hour}:${minute}:00Z`);
}

const LIMIT = 10_000;
/** 往前多讀一點：備份開始時還沒做完的刪除，記的是比較早的時間。多做的只會讓少數人多重設一次密碼。 */
const MARGIN_MS = 3_600_000;

/** Analytics Engine 裡的紀錄。last 是備份裡最後一批的批號，之後的要一批不少；讀不完整就停下來，不能當作已經刪完。 */
export async function recordedSince(since, last, { account, token }) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: `SELECT blob2 AS erased, index1 AS batch, _sample_interval AS sampled FROM liaoshu_events WHERE blob1 = 'erased' AND timestamp >= toDateTime(${Math.floor(since.getTime() / 1000)}) LIMIT ${LIMIT}`,
  });
  if (!response.ok) throw new Error(`讀不到刪除紀錄：Analytics Engine 回應 ${response.status}`);
  const { data } = await response.json();
  const batches = new Set(data.map((row) => Number(/^erased-(\d+)$/.exec(row.batch)?.[1])));
  const newest = Math.max(last, ...batches);
  const complete = Array.from({ length: newest - last }, (_, i) => last + 1 + i).every((batch) => batches.has(batch));
  if (data.length >= LIMIT || Number.isNaN(newest) || !complete || data.some((row) => Number(row.sampled) !== 1)) throw new Error("刪除紀錄讀不完整，先不要上線。請改用 OLD_DATABASE_URL 從舊資料庫讀");
  return { erased: data.flatMap((row) => row.erased.split(" ")), newest };
}

const ERASE = {
  account: "with closing as (update accounts.users set closing_at = now() where id = $1 returning id) select id from closing",
  channel: "delete from public.channels where id = $1 returning id",
  page: "delete from public.activity_pages where id = $1 returning id",
  entry: "delete from public.page_entries where id = $1 returning id",
  person: "select public.delete_person(p.workspace_id, p.id) as result from public.people p where p.id = $1",
  contact: "select public.delete_contact(c.workspace_id, c.id) as result from public.contacts c where c.id = $1",
  email: "update public.contacts set email = null where email_id = $1 returning id",
  // 備份裡是舊的密碼，不能再用：清掉後要用「忘記密碼？」重新設定。兩步驟驗證沒改過就照舊，仍然要過第二步
  password: "update accounts.users set password_hash = null where id = $1 and password_hash is not null returning id",
  factor: `with factor as (delete from accounts.second_factors where user_id = $1 returning user_id)
    update accounts.users set password_hash = null where id = $1 and (password_hash is not null or exists (select 1 from factor)) returning id`,
  code: "update accounts.recovery_codes set used_at = now() where id = $1 and used_at is null returning id",
};

/** 回傳這次真的刪了幾筆；已經不在的跳過 */
export async function eraseAgain(db, erased) {
  const values = new Set(erased.filter((value) => !value.startsWith("merge:")));
  // 併進去之後才刪掉的人，備份裡可能還是分開的兩筆，兩筆都要刪
  const merges = erased.filter((value) => value.startsWith("merge:")).map((value) => value.split(":"));
  for (let size = -1; size !== values.size; ) {
    size = values.size;
    for (const [, from, into] of merges) if (values.has(`person:${into}`)) values.add(`person:${from}`);
  }
  let count = 0;
  for (const value of values) {
    const [what, id] = value.split(":");
    const { rows } = await db.query(ERASE[what], [id]);
    if (rows.length === 0) continue;
    if (what === "account") {
      await db.query("select public.account_erase($1)", [id]);
      await db.query("select public.account_forget($1)", [id]);
    } else if (rows[0].result === "busy") throw new Error(`${value} 正在使用中，請稍後再執行一次`);
    count += 1;
  }
  return count;
}

const lastBatch = async (db) => Number((await db.query("select last from ops.erased_batch")).rows[0].last);

/** 批號接著舊資料庫用過的往下編，不重複：之後再還原一次時，才看得出有沒有少一批 */
export const continueFrom = (db, newest) => db.query("update ops.erased_batch set last = greatest(last, $1)", [newest]);

async function connected(connectionString, run) {
  const db = new pg.Client({ connectionString });
  await db.connect();
  try {
    return await run(db);
  } finally {
    await db.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { DATABASE_URL, OLD_DATABASE_URL, CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_ANALYTICS_TOKEN: token } = process.env;
  if (!process.argv[2] || !DATABASE_URL || (!OLD_DATABASE_URL && (!account || !token))) throw new Error("需要備份檔、DATABASE_URL，以及 CLOUDFLARE_ACCOUNT_ID 和 CLOUDFLARE_ANALYTICS_TOKEN（或 OLD_DATABASE_URL）");
  const since = new Date(backupTime(process.argv[2]).getTime() - MARGIN_MS);
  // 舊資料庫的紀錄最完整：和刪除在同一筆交易裡寫下，保留 15 天
  const { erased, newest } = OLD_DATABASE_URL
    ? await connected(OLD_DATABASE_URL, async (db) => ({
        erased: (await db.query("select value from ops.erased where at >= $1 order by seq", [since])).rows.map((row) => row.value),
        newest: await lastBatch(db),
      }))
    : await recordedSince(since, await connected(DATABASE_URL, lastBatch), { account, token });
  const count = await connected(DATABASE_URL, async (db) => {
    const done = await eraseAgain(db, erased);
    await continueFrom(db, newest);
    return done;
  });
  console.log(`備份之後有 ${erased.length} 筆紀錄，這次處理了 ${count} 筆。`);
}
