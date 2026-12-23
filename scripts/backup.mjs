// 把整個資料庫備份成一個加密的檔案。只有拿得到解密金鑰的人打得開，做備份的地方不需要解密金鑰。
//   DATABASE_URL=<Neon 直連網址> BACKUP_RECIPIENT=<age1 開頭的公鑰> node scripts/backup.mjs <輸出資料夾>
//   DATABASE_URL=… node scripts/backup.mjs --done      檔案存好之後執行，記下這次成功；超過 26 小時沒有新的，網站會寄信通知
// 需要 Docker（用官方的 Postgres 映像檔執行 pg_dump）。金鑰與還原方式見 docs/deploy.md「備份」。
//
// 檔案內容：age 加密的一行 JSON（每張表的筆數）加上 pg_dump 的自訂格式。畫面只顯示檔名與大小，不顯示任何資料。
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, rename, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Encrypter } from "age-encryption";
import pg from "pg";
import { countRows, SCHEMAS, dockerPostgres } from "./lib/backup.mjs";

const [target] = process.argv.slice(2);
const { DATABASE_URL, BACKUP_RECIPIENT } = process.env;
if (!DATABASE_URL) throw new Error("沒有設定 DATABASE_URL");
if (!target) throw new Error("請指定輸出資料夾");

const TRIES = 3;
const RETRY_MS = 5000;

if (target === "--done") {
  await withDb((db) => db.query("insert into ops.heartbeats (name, at) values ('backup', now()) on conflict (name) do update set at = excluded.at"));
  console.log("已記下這次備份");
} else {
  if (!BACKUP_RECIPIENT) throw new Error("沒有設定 BACKUP_RECIPIENT，不做沒加密的備份");
  // 一時斷線或連線數滿了就重做，每次都從頭開始；原因照樣印出來
  for (let i = 1; ; i += 1) {
    try {
      await withDb((db) => backup(db, target, BACKUP_RECIPIENT));
      break;
    } catch (err) {
      console.error(`第 ${i} 次沒有成功：${err.message}`);
      if (i === TRIES) throw err;
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
}

async function withDb(work) {
  const db = new pg.Client({ connectionString: DATABASE_URL });
  // 閒置時斷線不會讓任何查詢失敗，只會發出這個事件；沒有接住的話整個程式會中止，不會重試
  db.on("error", (err) => console.error(`資料庫連線中斷：${err.message}`));
  try {
    await db.connect();
    return await work(db);
  } finally {
    await db.end().catch(() => {});
  }
}

async function backup(db, folder, recipient) {
  const encrypter = new Encrypter();
  encrypter.addRecipient(recipient);
  const at = new Date().toISOString();
  const file = join(folder, `liaoshu-${at.slice(0, 16).replaceAll(":", "")}Z.age`);
  const partial = `${file}.partial`;
  await mkdir(folder, { recursive: true });

  // 筆數和備份內容取自同一個時間點，還原後才能逐表核對
  await db.query("begin isolation level repeatable read read only");
  // pg_dump 執行期間這條連線都閒著，Neon 預設 5 分鐘就會切斷
  await db.query("set local idle_in_transaction_session_timeout = 0");
  const snapshot = (await db.query("select pg_export_snapshot() as id")).rows[0].id;
  const header = Buffer.from(`${JSON.stringify({ at, tables: await countRows(db) })}\n`);

  const dump = spawn(...dockerPostgres(DATABASE_URL, `pg_dump -d "$DATABASE_URL" -Fc --snapshot=${snapshot} ${SCHEMAS.map((s) => `-n ${s}`).join(" ")} -e pgcrypto`));
  const finished = new Promise((resolve, reject) => {
    dump.on("error", reject);
    dump.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`pg_dump 失敗（${code}）`))));
  });
  // 前面先出錯時，交易會結束，pg_dump 也跟著失敗；要回報的是最早的那個錯誤
  finished.catch(() => {});
  async function* content() {
    yield header;
    yield* dump.stdout;
    // pg_dump 中途失敗時，這裡丟出錯誤，不會留下看起來完整的檔案
    await finished;
  }
  try {
    const encrypted = await encrypter.encrypt(Readable.toWeb(Readable.from(content(), { objectMode: false })));
    await Promise.all([pipeline(Readable.fromWeb(encrypted), createWriteStream(partial, { mode: 0o600 })), finished]);
  } catch (err) {
    dump.kill();
    await unlink(partial).catch(() => {});
    throw err;
  }
  await rename(partial, file);
  console.log(`${file}（${Math.ceil((await stat(file)).size / 1024)} KB）`);
}
