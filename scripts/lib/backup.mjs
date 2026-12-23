// 備份與還原共用的部分。

/** auth 由 Neon 的 Data API 或第一個 migration 建立，不在備份裡 */
export const SCHEMAS = ["public", "accounts", "ops"];

/** 每張表的筆數 */
export async function countRows(db) {
  const { rows } = await db.query("select format('%I.%I', schemaname, tablename) as name from pg_catalog.pg_tables where schemaname = any($1) order by 1", [SCHEMAS]);
  const counts = {};
  for (const { name } of rows) counts[name] = Number((await db.query(`select count(*) from ${name}`)).rows[0].count);
  return counts;
}

/** 用官方映像檔執行 Postgres 的工具。連線網址用環境變數帶進容器，不會出現在 docker 的指令紀錄裡。 */
export const dockerPostgres = (url, command) => [
  "docker",
  ["run", "--rm", "-i", "--network", "host", "-e", "DATABASE_URL", "postgres:17-alpine", "sh", "-c", command],
  { env: { ...process.env, DATABASE_URL: url }, stdio: ["pipe", "pipe", "inherit"] },
];
