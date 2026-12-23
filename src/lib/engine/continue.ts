import "server-only";
import { sendBroadcasts } from "../broadcast/send";
import { workerEnv } from "../cloudflare";
import type { Db } from "../db/client";
import { notifyWaiting } from "../notify";
import { leftUnfinished, subrequestLimit, withSubrequests } from "../subrequests";
import { processEvents } from "./process";

/** 最多接著做幾輪；再多就留給排程。叫起新的執行也算一次對外連線，所以要從這次的次數裡先留下來。 */
const MAX_ROUNDS = 15;

type Self = { fetch: (request: Request) => Promise<Response> };

/** 先做一輪；這次執行的對外連線不夠時，叫起新的執行接著做同一段，不必等到下一次排程。 */
async function runNow(run: () => Promise<unknown>, part: "fresh" | "broadcasts"): Promise<void> {
  const self = workerEnv<{ WORKER_SELF_REFERENCE?: Self }>()?.WORKER_SELF_REFERENCE;
  const unfinished = await withSubrequests(async () => {
    await run();
    return leftUnfinished();
  }, subrequestLimit() - MAX_ROUNDS);
  if (!self || !unfinished) return;
  const { APP_URL, CRON_SECRET } = process.env;
  try {
    for (let i = 0; i < MAX_ROUNDS; i += 1) {
      const response = await self.fetch(new Request(new URL(`/api/cron/process?part=${part}`, APP_URL), { headers: { authorization: `Bearer ${CRON_SECRET}` } }));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (!((await response.json()) as { more: boolean }).more) return;
    }
  } catch (err) {
    console.error(`[${part}] 沒有接著做完，留給排程：`, err instanceof Error ? err.message : err);
  }
}

/** 處理 Webhook 剛收到的事件，粉絲不必等到下一次排程才收到回覆；自動回覆處理不了的，馬上通知商家。 */
export const processNow = (db: Db, ids: string[]) =>
  runNow(async () => {
    await processEvents(db, ids);
    await notifyWaiting(db);
  }, "fresh");

/** 商家剛按下送出的群發消息 */
export const broadcastNow = (db: Db) => runNow(() => sendBroadcasts(db), "broadcasts");
