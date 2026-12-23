import Link from "next/link";
import { analyticsReady, visitsBySource } from "@/lib/analytics";
import { requirePlatformAdmin } from "@/lib/auth";
import { isSource, SOURCES } from "@/lib/source";
import { List, ListItem } from "./list";

// 平台管理的「從來訪到第一位粉絲」。來訪數來自 Cloudflare，註冊之後的來自資料庫，打開這一頁才查。

const PERIODS = [7, 30, 90];
const DAY = 86_400_000;

export const readDays = (value: string | string[] | undefined) => PERIODS.find((days) => String(days) === value) ?? 30;

const STEPS = [
  { key: "visits", label: "來訪" },
  { key: "signups", label: "註冊" },
  { key: "verified", label: "完成驗證" },
  { key: "activity", label: "做出活動" },
  { key: "live", label: "活動上線" },
  { key: "fan", label: "有粉絲" },
] as const;
type Counts = Record<(typeof STEPS)[number]["key"], number>;

const number = (value: number) => value.toLocaleString("zh-TW");
const sourceName = (source: string) => (isSource(source) ? SOURCES[source] : "沒有記錄到");

/** 台北時間 days 天前（含今天）的日期 */
const firstDay = (days: number) => new Date(Date.now() - (days - 1) * DAY).toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" });

export async function Funnel({ days }: { days: number }) {
  const { db } = await requirePlatformAdmin();
  const day = firstDay(days);
  const ready = analyticsReady();
  const [reached, visits] = await Promise.all([
    db.rpc("platform_funnel", { p_since: day }),
    ready
      ? visitsBySource(new Date(`${day}T00:00:00+08:00`)).catch((err: unknown) => {
          console.error("[admin] 來訪數讀不到：", err instanceof Error ? err.message : err);
          return null;
        })
      : null,
  ]);

  const rows = new Map<string, Counts>();
  const row = (source: string) => {
    const found = rows.get(source) ?? { visits: 0, signups: 0, verified: 0, activity: 0, live: 0, fan: 0 };
    rows.set(source, found);
    return found;
  };
  for (const { source, ...counts } of reached.data ?? []) Object.assign(row(source), counts);
  for (const [source, count] of Object.entries(visits ?? {})) row(source).visits = count;
  const sorted = [...rows].sort(([, a], [, b]) => b.signups - a.signups || b.visits - a.visits);
  const total = (key: keyof Counts) => sorted.reduce((sum, [, counts]) => sum + counts[key], 0);

  /** 沒有來訪數時顯示破折號，不要顯示成 0 */
  const show = (key: keyof Counts, value: number) => (key === "visits" && !visits ? "—" : number(value));
  /** 註冊看佔來訪的幾成，後面每一步都看佔註冊的幾成。粉絲也可能從私訊來，不一定先有活動，所以不和上一步比。 */
  const rate = (key: keyof Counts) => {
    if (key === "visits") return null;
    const [base, name] = key === "signups" ? ([visits ? total("visits") : 0, "來訪"] as const) : ([total("signups"), "註冊"] as const);
    // 來訪比註冊晚開始記，一開始會超過 100%，那時不顯示
    return base > 0 && total(key) <= base ? `${name}的 ${Math.round((total(key) / base) * 100)}%` : null;
  };

  return (
    <section className="mb-8" aria-labelledby="funnel-title">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-5 gap-y-1">
        <h2 id="funnel-title" className="section-title">
          從來訪到第一位粉絲
        </h2>
        <nav aria-label="期間" className="flex gap-4 text-[0.9rem]">
          {PERIODS.map((n) => (
            <Link key={n} href={`/admin?days=${n}`} scroll={false} aria-current={n === days ? "true" : undefined} className={n === days ? "font-bold" : "text-jade-deep underline underline-offset-2"}>
              {n} 天
            </Link>
          ))}
        </nav>
      </div>
      {reached.error ? (
        <p role="alert" className="notice notice-error">
          註冊的數字沒有載入成功。請重新整理頁面再試一次。
        </p>
      ) : (
        <>
          {visits ? null : (
            <p className={`notice mb-3 ${ready ? "notice-warn" : ""}`}>{ready ? "來訪數暫時讀不到，其他數字不受影響。" : "來訪數還沒接上，設定方式見 docs/deploy.md 的「來訪數與監控」。"}</p>
          )}
          <dl className="border-line grid grid-cols-2 overflow-hidden rounded-[var(--radius-panel)] border bg-line-soft gap-px sm:grid-cols-3 lg:grid-cols-6">
            {STEPS.map(({ key, label }) => (
              <div key={key} className="bg-surface px-4 py-3">
                <dt className="muted text-[0.86rem]">{label}</dt>
                <dd className="h-display mt-0.5 text-[1.3rem]">{show(key, total(key))}</dd>
                <dd className="muted text-[0.84rem]">{rate(key) ?? "\u00a0"}</dd>
              </div>
            ))}
          </dl>
          <p className="muted mt-2 mb-3 text-[0.88rem]">只算這 {days} 天內註冊的人走到哪一步；刪除帳號的人只留在註冊數，刪掉活動或粉絲後對應的步驟也會減少。來訪是從站外打開介紹頁的次數，同一個人來兩次算兩次。</p>
          {sorted.length > 0 ? (
            <List label="各個來源">
              {sorted.map(([source, counts]) => (
                <ListItem key={source} title={sourceName(source)}>
                  <dl className="grid grid-cols-3 gap-x-4 gap-y-2 pt-1 sm:grid-cols-6">
                    {STEPS.map(({ key, label }) => (
                      <div key={key}>
                        <dt className="muted text-[0.84rem]">{label}</dt>
                        <dd>{show(key, counts[key])}</dd>
                      </div>
                    ))}
                  </dl>
                </ListItem>
              ))}
            </List>
          ) : null}
        </>
      )}
    </section>
  );
}
