import { hasBearer } from "@/lib/bearer";
import { adminDb } from "@/lib/db/client";
import { launchState } from "@/lib/launch";

// 給 scripts/launch-check.mjs 用，要帶 Authorization: Bearer <MONITOR_SECRET>。
export async function GET(request: Request) {
  if (!hasBearer(request, process.env.MONITOR_SECRET)) return new Response("Unauthorized", { status: 401 });
  return Response.json(await launchState(adminDb()), { headers: { "Cache-Control": "no-store" } });
}
