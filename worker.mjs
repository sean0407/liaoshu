// Cloudflare Workers 的進入點：網頁交給 Next.js（OpenNext 產生的 handler），排程呼叫同一個 cron 網址。
import handler from "./.open-next/worker.js";

/** 事件與訊息一次做不完時，最多連續做幾輪；剩下的等下一次排程 */
const MAX_ROUNDS = 10;

const worker = {
  fetch: handler.fetch,

  async scheduled(_event, env) {
    // 第一次部署到設定完成之間還沒有這些值
    if (!env.APP_URL || !env.CRON_SECRET) return console.warn("[cron] 還沒設定 APP_URL 或 CRON_SECRET，先不執行");
    const failures = [];
    for (const [part, rounds] of [["cleanup", MAX_ROUNDS], ["events", MAX_ROUNDS], ["messages", MAX_ROUNDS], ["broadcasts", MAX_ROUNDS]]) {
      for (let i = 0; i < rounds; i += 1) {
        // 透過綁定呼叫自己：每一次都是新的執行，有自己的運算時間與 50 次對外連線。
        const request = new Request(new URL(`/api/cron/process?part=${part}`, env.APP_URL), { headers: { authorization: `Bearer ${env.CRON_SECRET}` } });
        // 每一段各自接住錯誤，前面失敗也不會讓後面的跳過。
        try {
          const response = await env.WORKER_SELF_REFERENCE.fetch(request);
          const result = await response.text();
          if (!response.ok) throw new Error(`${response.status}：${result.slice(0, 300)}`);
          if (!JSON.parse(result).more) break;
        } catch (err) {
          failures.push(`${part} ${err instanceof Error ? err.message : err}`);
          break;
        }
      }
    }
    // 丟出錯誤，Cloudflare 的排程紀錄才會顯示失敗。
    if (failures.length > 0) throw new Error(`排程失敗：${failures.join("；")}`);
  },
};

export default worker;
