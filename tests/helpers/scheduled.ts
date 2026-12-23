import { readFileSync } from "node:fs";
import { visitSource } from "@/lib/source";

type Env = { APP_URL?: string; CRON_SECRET?: string; WORKER_SELF_REFERENCE: { fetch: (request: Request) => Promise<Response> }; EVENTS?: { writeDataPoint: (point: { blobs: unknown[] }) => void } };
type Worker = { scheduled: (event: unknown, env: Env) => Promise<void>; fetch: (request: Request, env: Env, ctx: unknown) => Promise<Response> };

// worker.mjs 會載入建置後才有的檔案，測試時把 import 換成這裡給的，其餘照原樣執行。
const parts = { visitSource, handler: { fetch: (): Response => new Response("") } };
(globalThis as Record<string, unknown>).testWorkerParts = parts;
const source = readFileSync("worker.mjs", "utf8").replace(/^import (.+) from .*$/gm, (_, names: string) => `const { ${names.replace(/[{} ]/g, "")} } = globalThis.testWorkerParts;`);
const loaded = (await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(source)}`)) as { default: Worker };
export default loaded.default;

/** 網站本身的回應由 respond 決定 */
export function workerWith(respond: () => Response): Worker {
  parts.handler.fetch = respond;
  return loaded.default;
}
