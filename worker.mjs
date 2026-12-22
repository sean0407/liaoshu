// Cloudflare Workers 的進入點：網頁交給 Next.js（OpenNext 產生的 handler），排程呼叫同一個 cron 網址。
import handler from "./.open-next/worker.js";

const worker = {
  fetch: handler.fetch,

  async scheduled(_event, env, ctx) {
    const request = new Request(new URL("/api/cron/process", env.APP_URL), { headers: { authorization: `Bearer ${env.CRON_SECRET}` } });
    const response = await handler.fetch(request, env, ctx);
    // 讀完內容才算做完；失敗時丟出錯誤，Cloudflare 的排程紀錄才會顯示失敗。
    const result = await response.text();
    if (!response.ok) throw new Error(`排程失敗 ${response.status}：${result.slice(0, 500)}`);
  },
};

export default worker;
