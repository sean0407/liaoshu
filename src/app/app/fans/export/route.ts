import type { NextRequest } from "next/server";
import { t } from "@/i18n/app";
import { requireContext } from "@/lib/auth";
import { isUuid, readParam } from "@/lib/contact-list";
import { csvError, csvResponse, csvTime } from "@/lib/csv";
import { fansToExport } from "@/lib/pages/lists";

// 匯出粉絲名單 CSV，條件和畫面上的篩選一樣。只用登入者自己的連線查詢（受 RLS 限制）。

// 資料庫 API 一次最多回 1,000 筆，所以分批拿。免費的 Workers 一次請求最多 50 次對外連線。
const BATCH = 1000;
const MAX_ROWS = 20_000;

const text = t.fans.export;

export async function GET(request: NextRequest) {
  const ctx = await requireContext();
  const params = request.nextUrl.searchParams;
  const from = readParam(params.get("from") ?? undefined);
  const filters = { q: readParam(params.get("q") ?? undefined), tag: readParam(params.get("tag") ?? undefined, 200), from: isUuid(from) ? from : "" };

  const rows: string[][] = [[...text.header]];
  try {
    for (let offset = 0; ; offset += BATCH) {
      const fans = await fansToExport(ctx.db, ctx.workspace.id, filters, offset, BATCH);
      // 不要默默少給：超過上限時在最後一列說清楚
      if (offset >= MAX_ROWS) {
        if (fans.length > 0) rows.push([text.more(MAX_ROWS.toLocaleString("zh-TW"))]);
        break;
      }
      for (const fan of fans) {
        const account = (platform: string) => fan.contacts.find((c) => c.channels?.platform === platform);
        const line = account("line");
        rows.push([
          fan.display_name ?? "",
          fan.contact_points.find((c) => c.kind === "email")?.value ?? "",
          line?.display_name ?? "",
          account("instagram")?.username ?? "",
          fan.tags.join("、"),
          fan.contact_points.some((c) => !c.opted_out_at) ? t.fans.reachable : t.fans.optedOut,
          fan.page?.title ?? "",
          csvTime(fan.first_reachable_at),
          fan.page_entries
            .map((entry) => [entry.activity_pages?.title ?? "", ...((entry.answers ?? []) as { question: string; answer: string }[]).map((a) => `${a.question} ${a.answer}`)].filter(Boolean).join("："))
            .join("；"),
        ]);
      }
      if (fans.length < BATCH) break;
    }
  } catch (error) {
    console.error("[fans]", error instanceof Error ? error.message : error);
    return csvError(text.failed);
  }
  return csvResponse("fans", rows);
}
