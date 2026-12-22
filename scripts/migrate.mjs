// 依檔名順序套用 db/migrations 裡還沒跑過的 SQL，每個檔案一筆交易。
//   不加參數只會動本機的資料庫，就算 shell 裡設了 DATABASE_URL 也一樣。
//   正式環境：DATABASE_URL=<Neon 直連網址，不要用 -pooler 的> npm run db:deploy
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import pg from "pg";

const dir = new URL("../db/migrations/", import.meta.url);
const deploy = process.argv.includes("--deploy");
if (deploy && !process.env.DATABASE_URL) throw new Error("沒有設定 DATABASE_URL");
const connectionString = deploy ? process.env.DATABASE_URL : "postgres://app_owner:local@127.0.0.1:55622/liaoshu";
const db = new pg.Client({ connectionString });
if (deploy) console.log(`套用到 ${db.host} 的 ${db.database}`);
await db.connect();
try {
  // 同時有兩個部署在跑時，後面的等前面做完。
  await db.query("select pg_advisory_lock(727272)");
  await db.query("create schema if not exists ops");
  await db.query("create table if not exists ops.migrations (name text primary key, checksum text not null, applied_at timestamptz not null default now())");
  const applied = new Map((await db.query("select name, checksum from ops.migrations")).rows.map((r) => [r.name, r.checksum]));
  for (const name of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = await readFile(new URL(name, dir), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    if (applied.has(name)) {
      if (applied.get(name) !== checksum) throw new Error(`${name} 套用後又被改過。請新增一個 migration，不要改舊的（本機可以執行 npm run db:reset）。`);
      continue;
    }
    await db.query("begin");
    try {
      await db.query(sql);
      await db.query("insert into ops.migrations (name, checksum) values ($1, $2)", [name, checksum]);
      await db.query("commit");
    } catch (err) {
      await db.query("rollback");
      throw new Error(`${name}：${err.message}`, { cause: err });
    }
    console.log(`已套用 ${name}`);
  }
  await db.query("notify pgrst, 'reload schema'");
} finally {
  await db.end();
}
