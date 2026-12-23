import "server-only";
import { workerEnv } from "./cloudflare";
import { isSource, type Source } from "./source";

// 讀 Cloudflare Workers Analytics Engine。資料由 worker.mjs 寫入，保留 3 個月，不經過資料庫。
//   blob1：visit（來訪）、error（網站回 5xx）、cron（排程跑完一輪）、monitor（GitHub 上的監控順利檢查完）、erased（刪掉的帳號或粉絲）
//   blob2：來訪的來源；排程是 ok 或 failed；刪除是一批「種類:編號」，用空格隔開
// 被抽樣時一筆代表好幾筆，所以一律加總 _sample_interval。

const DATASET = "liaoshu_events";
const TIMEOUT_MS = 8000;

const settings = () => ({ account: process.env.CLOUDFLARE_ACCOUNT_ID, token: process.env.CLOUDFLARE_ANALYTICS_TOKEN });

export const analyticsReady = () => Object.values(settings()).every(Boolean);

type Row = Record<string, string | number>;

async function query(sql: string): Promise<Row[]> {
  const { account, token } = settings();
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: sql,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Analytics Engine 回應 ${response.status}`);
  return ((await response.json()) as { data: Row[] }).data;
}

const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

/** 從 since 到現在，每個來源來訪幾次 */
export async function visitsBySource(since: Date): Promise<Partial<Record<Source, number>>> {
  const rows = await query(`SELECT blob2 AS source, SUM(_sample_interval) AS visits FROM ${DATASET} WHERE blob1 = 'visit' AND timestamp >= toDateTime(${seconds(since)}) GROUP BY source`);
  return Object.fromEntries(rows.flatMap((row) => (isSource(row.source) ? [[row.source, Number(row.visits)]] : [])));
}

/** 排程半小時一次；超過這個時間完全沒跑，就算停了 */
const CRON_LATE_MINUTES = 40;
/** 有跑但其中一段失敗時，連續兩輪都失敗才算停了：偶爾一次連線失敗，下一輪就會補上 */
const CRON_FAILING_MINUTES = 70;
const ERROR_WINDOW_MINUTES = 30;
/** 這段時間內的錯誤到這個數字，就算突然變多 */
const ERRORS_HIGH = 20;

export type Status = { cron: "ok" | "late"; errors: "ok" | "high" };

async function count(where: string, minutes: number): Promise<number> {
  const rows = await query(`SELECT SUM(_sample_interval) AS n FROM ${DATASET} WHERE ${where} AND timestamp > NOW() - INTERVAL '${minutes}' MINUTE`);
  return Number(rows[0]?.n ?? 0);
}

/** 排程有沒有照跑、錯誤有沒有變多。給外面的監控用，不叫醒資料庫。 */
export async function siteStatus(): Promise<Status> {
  const [rounds, good, errors] = await Promise.all([
    count("blob1 = 'cron'", CRON_LATE_MINUTES),
    count("blob1 = 'cron' AND blob2 = 'ok'", CRON_FAILING_MINUTES),
    count("blob1 = 'error'", ERROR_WINDOW_MINUTES),
  ]);
  return { cron: rounds > 0 && good > 0 ? "ok" : "late", errors: errors >= ERRORS_HIGH ? "high" : "ok" };
}

/** 監控每次順利檢查完會回報一次；minutes 分鐘內有沒有收到 */
export const monitorSeen = async (minutes: number) => (await count("blob1 = 'monitor'", minutes)) > 0;

type Events = { writeDataPoint(point: { indexes: string[]; blobs: string[]; doubles: number[] }): void };

/** 記一筆，格式和 worker.mjs 相同；不在 Workers 上時回傳 false */
function record(kind: string, value = "", index = kind): boolean {
  const events = workerEnv<{ EVENTS?: Events }>()?.EVENTS;
  events?.writeDataPoint({ indexes: [index], blobs: [kind, value], doubles: [1] });
  return events !== undefined;
}

/** 監控順利檢查完一次 */
export const recordMonitor = () => record("monitor");

/** 記下一批刪除（用空格隔開）。index 帶批號：同一個 index 短時間寫太多會被抽樣，而且還原時要看得出少了哪一批。 */
export const recordErased = (values: string[], batch: number) => record("erased", values.join(" "), `erased-${batch}`);
