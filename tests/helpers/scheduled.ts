import { readFileSync } from "node:fs";

type Env = { APP_URL?: string; CRON_SECRET?: string; WORKER_SELF_REFERENCE: { fetch: (request: Request) => Promise<Response> } };

// worker.mjs 會載入建置後才有的檔案，測試時把那一行換掉，其餘照原樣執行。
const source = readFileSync("worker.mjs", "utf8").replace(/^import handler from .*$/m, "const handler = { fetch() {} };");
const loaded = (await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(source)}`)) as { default: { scheduled: (event: unknown, env: Env) => Promise<void> } };
export default loaded.default;
