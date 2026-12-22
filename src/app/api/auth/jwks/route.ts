import { publicKeys } from "@/lib/db/token";

// 資料庫用這裡的公鑰驗證伺服器簽的憑證。內容可以公開。
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(publicKeys(), { headers: { "Cache-Control": "public, max-age=300" } });
}
