import "server-only";
import { workerEnv } from "../cloudflare";
import type { Db } from "../db/client";
import { leftUnfinished, withSubrequests } from "../subrequests";
import { processEvents } from "./process";

/** 最多接著做幾輪；再多就留給排程 */
const MAX_ROUNDS = 20;

type Self = { fetch: (request: Request) => Promise<Response> };

/** 處理 Webhook 剛收到的事件。這次執行的對外連線不夠時，叫起新的執行接著做，粉絲不必等到下一次排程才收到回覆。 */
export async function processNow(db: Db, ids: string[]): Promise<void> {
  await withSubrequests(async () => {
    await processEvents(db, ids);
    const self = workerEnv<{ WORKER_SELF_REFERENCE?: Self }>()?.WORKER_SELF_REFERENCE;
    if (!self || !leftUnfinished()) return;
    const { APP_URL, CRON_SECRET } = process.env;
    try {
      for (let i = 0; i < MAX_ROUNDS; i += 1) {
        const response = await self.fetch(new Request(new URL("/api/cron/process?part=fresh", APP_URL), { headers: { authorization: `Bearer ${CRON_SECRET}` } }));
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (!((await response.json()) as { more: boolean }).more) return;
      }
    } catch (err) {
      console.error("[webhook] 沒有接著做完，留給排程：", err instanceof Error ? err.message : err);
    }
  });
}
