// 依本機資料庫產生 src/lib/database.types.ts。Supabase CLI 會把連線提示也印到標準輸出，只留型別的部分。
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const url = "postgres://app_owner:local@127.0.0.1:55622/liaoshu";
const output = execFileSync("supabase", ["gen", "types", "typescript", "--db-url", url, "--schema", "public"], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "inherit"],
});
const start = output.indexOf("export type Json");
if (start < 0) throw new Error("產生的內容裡沒有型別");
writeFileSync(new URL("../src/lib/database.types.ts", import.meta.url), output.slice(start));
