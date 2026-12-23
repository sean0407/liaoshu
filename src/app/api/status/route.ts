import { connection } from "next/server";
import { analyticsReady, recordMonitor, siteStatus } from "@/lib/analytics";
import { hasBearer } from "@/lib/bearer";

// 給 GitHub 上的監控用（scripts/monitor.mjs），要帶 Authorization: Bearer <MONITOR_SECRET>。
// GET：排程有沒有照跑、錯誤有沒有突然變多。POST：監控回報自己順利檢查完一次。
// 都不碰資料庫，每 15 分鐘查一次也不會用掉 Neon 的運算時數。

const UNKNOWN = { cron: "unknown", errors: "unknown" };
const unauthorized = () => new Response("Unauthorized", { status: 401 });

export async function GET(request: Request) {
  await connection();
  if (!hasBearer(request, process.env.MONITOR_SECRET)) return unauthorized();
  if (!analyticsReady()) return Response.json(UNKNOWN);
  try {
    return Response.json(await siteStatus());
  } catch (err) {
    console.error("[status] 讀不到：", err instanceof Error ? err.message : err);
    return Response.json(UNKNOWN);
  }
}

export async function POST(request: Request) {
  if (!hasBearer(request, process.env.MONITOR_SECRET)) return unauthorized();
  return new Response(null, { status: recordMonitor() ? 204 : 503 });
}
