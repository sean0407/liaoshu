// 把 scripts/backup.mjs 的備份還原到一個空的資料庫，並逐表核對筆數。
//   DATABASE_URL=<空資料庫的直連網址> BACKUP_IDENTITY_FILE=<解密金鑰的檔案> node scripts/restore.mjs <備份檔>
// 只還原到空的資料庫：裡面已經有表格就停止，不會覆蓋現有資料。需要 Docker。
// 解密後的內容只經過記憶體和用完即刪的容器，不會存成檔案。
import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Decrypter } from "age-encryption";
import pg from "pg";
import { countRows, dockerPostgres } from "./lib/backup.mjs";

const [file] = process.argv.slice(2);
const { DATABASE_URL, BACKUP_IDENTITY_FILE } = process.env;
if (!file || !DATABASE_URL || !BACKUP_IDENTITY_FILE) throw new Error("需要備份檔、DATABASE_URL 與 BACKUP_IDENTITY_FILE");

const decrypter = new Decrypter();
const identity = /^AGE-SECRET-KEY-\S+/m.exec(await readFile(BACKUP_IDENTITY_FILE, "utf8"))?.[0];
if (!identity) throw new Error("BACKUP_IDENTITY_FILE 裡沒有 AGE-SECRET-KEY- 開頭的金鑰");
decrypter.addIdentity(identity);

const db = new pg.Client({ connectionString: DATABASE_URL });
await db.connect();
try {
  if (Object.keys(await countRows(db)).length > 0) throw new Error(`${db.host} 的 ${db.database} 已經有表格。請還原到新的空資料庫。`);
  const plain = Readable.fromWeb(await decrypter.decrypt(Readable.toWeb(createReadStream(file))));

  // 第一行是每張表的筆數，後面才是 pg_dump 的內容
  const chunks = plain[Symbol.asyncIterator]();
  let head = Buffer.alloc(0);
  while (!head.includes(10)) {
    const { value, done } = await chunks.next();
    if (done) throw new Error("備份檔不完整");
    head = Buffer.concat([head, value]);
  }
  const end = head.indexOf(10);
  const { at, tables } = JSON.parse(head.subarray(0, end).toString());
  async function* dump() {
    yield head.subarray(end + 1);
    yield* { [Symbol.asyncIterator]: () => chunks };
  }

  // 角色、auth.uid() 與預設權限由第一個 migration 建立。
  // 備份記的權限是和「沒有任何預設權限」比的差異，所以還原前要先拿掉預設權限，還原後再套回去；
  // 少了這一步，每張表都會多出登入者可以讀寫的權限。tests/backup.int.test.ts 會逐項比對。
  const base = await readFile(new URL("../db/migrations/20261201000000_base.sql", import.meta.url), "utf8");
  const defaults = base.match(/^alter default privileges .*;$/gm);
  await db.query(base);
  await db.query(`
    alter default privileges in schema public revoke all on tables from anonymous, authenticated, service_role;
    alter default privileges in schema public revoke all on sequences from anonymous, authenticated, service_role;
    alter default privileges in schema public revoke all on functions from anonymous, authenticated, service_role;
    alter default privileges grant execute on functions to public;`);
  const restore = spawn(
    ...dockerPostgres(
      DATABASE_URL,
      `cat > /tmp/dump && pg_restore -l /tmp/dump | grep -vE ' SCHEMA - public | COMMENT - SCHEMA public | DEFAULT ACL ' > /tmp/list && pg_restore -d "$DATABASE_URL" --no-owner --single-transaction -L /tmp/list /tmp/dump`,
    ),
  );
  const finished = new Promise((resolve, reject) => {
    restore.on("error", reject);
    restore.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`pg_restore 失敗（${code}）`))));
  });
  await Promise.all([pipeline(Readable.from(dump(), { objectMode: false }), restore.stdin), finished]);
  await db.query(defaults.join("\n"));

  const restored = await countRows(db);
  const names = [...new Set([...Object.keys(tables), ...Object.keys(restored)])].sort();
  for (const name of names) console.log(`${tables[name] === restored[name] ? "✓" : "✗"} ${name}：備份 ${tables[name] ?? "沒有"}，還原 ${restored[name] ?? "沒有"}`);
  if (names.some((name) => tables[name] !== restored[name])) throw new Error("筆數對不上");
  // 備份當時還沒送出的，現在多半已經送過或過時了。先停掉，免得一接上網站就再送一次。
  await db.query(`
    update public.messages set status = 'failed', error = '還原備份後不補送' where status in ('held', 'queued', 'sending');
    update public.webhook_events set status = 'ignored', payload = '{}', error = null, processed_at = now() where status in ('pending', 'processing', 'failed');
    -- 備份之後登出的裝置、用過的信件連結都不能再有效，所有人重新登入
    delete from accounts.sessions;
    delete from accounts.links;
    select public.stop_broadcast(b.workspace_id, b.id, '還原備份後不補寄') from public.broadcasts b where b.status = 'sending';`);
  await db.query("notify pgrst, 'reload schema'");
  console.log(`還原完成：${names.length} 張表筆數一致，內容是 ${at} 的版本。接著執行 npm run db:deploy 補上之後的 migration。`);
} finally {
  await db.end();
}
