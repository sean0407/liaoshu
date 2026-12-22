import { t } from "@/i18n/app";

// 首頁主角：這週新增的每一位粉絲都是一顆熟了的果子，顏色對應是哪個活動帶來的。

export type FanSummary = { total: number; fresh: number; sources: { pageId: string | null; source: string | null; title: string | null; count: number }[] };

/** 粉絲來源的名稱：活動標題，或直接從 LINE 進來 */
export const sourceName = (title: string | null | undefined, source: string | null) => title ?? (source === "line" ? t.home.fromLine : t.home.deletedPage);

/** 前五個來源各有顏色，其餘合併成灰色 */
const FRUIT = ["#f2a900", "#d9480f", "#3f8f4f", "#a8245a", "#4a78b5"];
const REST = "#93a097";
const MAX_DOTS = 72;

const n = (value: number) => value.toLocaleString("zh-TW");

export function FanHarvest({ summary }: { summary: FanSummary }) {
  const top = summary.sources.slice(0, FRUIT.length).map((s, i) => ({ title: sourceName(s.title, s.source), count: s.count, color: FRUIT[i] }));
  const rest = summary.sources.slice(FRUIT.length);
  const restCount = rest.reduce((sum, s) => sum + s.count, 0);
  const sources = restCount > 0 ? [...top, { title: t.home.others(rest.length), count: restCount, color: REST }] : top;
  const perDot = Math.max(1, Math.ceil(summary.fresh / MAX_DOTS));

  return (
    <section className="panel mb-8 p-5 sm:p-7">
      <h2 className="h-display text-[1.6rem] text-balance sm:text-[2rem]">
        {summary.fresh > 0
          ? t.home.fresh(n(summary.fresh)).map((part) => (
              <span key={part} className="inline-block">
                {part}
              </span>
            ))
          : t.home.freshNone}
      </h2>
      <p className="muted mt-1.5">{summary.total > 0 ? t.home.total(n(summary.total)) : t.home.noneHint}</p>
      {summary.fresh > 0 ? (
        <div className="mt-6 grid gap-x-10 gap-y-6 md:grid-cols-[1.2fr_1fr]">
          <div>
            <div aria-hidden="true" className="flex flex-wrap gap-1.5">
              {sources.flatMap((s) =>
                Array.from({ length: Math.ceil(s.count / perDot) }, (_, i) => (
                  <span key={`${s.color}-${i}`} className="fruit" style={{ "--fruit": s.color } as React.CSSProperties} />
                )),
              )}
            </div>
            {perDot > 1 ? <p className="hint">{t.home.perDot(perDot)}</p> : null}
          </div>
          <div>
            <h3 className="section-title">{t.home.sourcesTitle}</h3>
            <ul className="mt-2 space-y-2">
              {sources.map((s) => (
                <li key={s.color} className="flex items-start gap-2.5">
                  <span aria-hidden="true" className="fruit mt-1" style={{ "--fruit": s.color } as React.CSSProperties} />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{s.title}</span>
                  <span className="shrink-0 font-medium">
                    {n(s.count)} {t.home.unit}
                  </span>
                </li>
              ))}
            </ul>
            {rest.length > 0 ? (
              <details className="mt-3">
                <summary className="w-fit cursor-pointer text-[0.88rem] text-jade-deep underline underline-offset-2">{t.home.othersOpen}</summary>
                <ul className="mt-2 space-y-1.5 text-[0.93rem]">
                  {rest.map((s) => (
                    <li key={s.pageId ?? s.source ?? "deleted"} className="flex items-start gap-2.5">
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{sourceName(s.title, s.source)}</span>
                      <span className="shrink-0">
                        {n(s.count)} {t.home.unit}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
