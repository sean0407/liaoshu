import type { NextRequest } from "next/server";
import { t } from "@/i18n/app";
import { platformLabel } from "@/components/page";
import { requireContext } from "@/lib/auth";
import { contactName, contactSearchFilter, readParam, tagArrayLiteral } from "@/lib/contact-list";
import { csvError, csvResponse, csvTime } from "@/lib/csv";

// 匯出私訊名單 CSV。只用登入者自己的連線查詢（受 RLS 限制），所以只會匯出自己工作區的粉絲。

const MAX_ROWS = 5000;
// 資料庫 API 一次最多回 1,000 筆，所以分批拿。
const BATCH = 1000;

const HEADER = ["名稱", "帳號", "社群帳號", "平台", "Email", "電話", "標籤", "是否已追蹤", "最後傳訊時間", "建立時間"];

export async function GET(request: NextRequest) {
  const ctx = await requireContext();
  const q = readParam(request.nextUrl.searchParams.get("q") ?? undefined);
  const tag = readParam(request.nextUrl.searchParams.get("tag") ?? undefined, 30);
  const search = contactSearchFilter(q);

  const rows = [HEADER];
  for (let offset = 0; offset < MAX_ROWS; offset += BATCH) {
    let query = ctx.db
      .from("contacts")
      .select(
        "external_user_id, username, display_name, email, phone, tags, is_follower, last_inbound_at, created_at, channels (name, platform, mode)",
      );
    if (search) query = query.or(search);
    if (tag) query = query.contains("tags", tagArrayLiteral(tag));
    const { data, error } = await query
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(offset, Math.min(offset + BATCH, MAX_ROWS) - 1);

    if (error) return csvError(t.contacts.exportFailed);
    for (const contact of data) {
      rows.push([
        // 名稱和帳號都沒有時，用和名單頁一樣的代稱，這一列才認得出是誰。
        contact.display_name || (contact.username ? "" : contactName(contact)),
        contact.username ?? "",
        contact.channels ? `${contact.channels.name}${contact.channels.mode === "simulated" ? "（模擬）" : ""}` : "",
        contact.channels ? platformLabel(contact.channels.platform) : "",
        contact.email ?? "",
        contact.phone ?? "",
        contact.tags.join("、"),
        contact.is_follower === null ? "" : contact.is_follower ? "是" : "否",
        csvTime(contact.last_inbound_at),
        csvTime(contact.created_at),
      ]);
    }
    if (data.length < BATCH) break;
  }

  return csvResponse("contacts", rows);
}
