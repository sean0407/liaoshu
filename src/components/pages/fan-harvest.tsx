import { t } from "@/i18n/app";
import type { FreshFan } from "@/lib/pages/lists";
import { FanFruits } from "./fan-fruits";

// 首頁主角：這週新增的每一位粉絲都是一顆熟了的果子，顏色對應是哪個活動帶來的。

export type FanSummary = { total: number; fresh: number; sources: { pageId: string | null; source: string | null; title: string | null; count: number }[] };

/** 粉絲來源的名稱：活動標題，或直接從 LINE 進來 */
export const sourceName = (title: string | null | undefined, source: string | null) => title ?? (source === "line" ? t.home.fromLine : t.home.deletedPage);

/** 前五個來源各有顏色，其餘合併成灰色 */
const FRUIT = ["#f2a900", "#d9480f", "#3f8f4f", "#a8245a", "#4a78b5"];
const REST = "#93a097";

const n = (value: number) => value.toLocaleString("zh-TW");
const key = (s: { pageId: string | null; source: string | null }) => s.pageId ?? s.source ?? "deleted";

export function FanHarvest({ summary, fans }: { summary: FanSummary; fans: FreshFan[] }) {
  const sources = summary.sources.map((s, i) => ({ key: key(s), pageId: s.pageId, title: sourceName(s.title, s.source), count: s.count, color: FRUIT[i] ?? REST }));
  const color = new Map(sources.map((s) => [s.key, s.color]));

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
      {summary.total > 0 ? <p className="muted mt-1.5">{t.home.total(n(summary.total))}</p> : null}
      {summary.fresh > 0 ? (
        <FanFruits
          fans={fans.map((fan) => ({ ...fan, color: color.get(key(fan)) ?? REST, from: sourceName(fan.title, fan.source) }))}
          sources={sources.slice(0, FRUIT.length)}
          rest={sources.slice(FRUIT.length)}
          more={summary.fresh > fans.length}
        />
      ) : null}
    </section>
  );
}
