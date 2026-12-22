import { connection } from "next/server";
import { adminDb } from "@/lib/db/client";

// 部署後與監控用：網站和資料庫都正常才回 200。不放任何內部訊息。
export async function GET() {
  await connection();
  const { error } = await adminDb().from("rate_limits").select("key", { head: true }).limit(1);
  if (error) console.error("[health] 資料庫連不上：", error.message);
  return Response.json({ ok: !error, version: process.env.COMMIT ?? null }, { status: error ? 503 : 200, headers: { "Cache-Control": "no-store" } });
}
