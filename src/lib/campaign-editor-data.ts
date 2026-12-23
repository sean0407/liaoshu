import "server-only";
import type { AppContext } from "./auth";
import { must } from "./db/must";
import { parseFlowDefinition } from "./flow/types";
import { readLocale } from "./pages/types";

/** 留言回覆編輯器需要的選項：這個工作區的社群帳號、活動頁與私訊流程 */
export async function loadEditorOptions(ctx: AppContext) {
  const [channels, flows, pages] = await Promise.all([
    ctx.db.from("channels").select("id, name, platform, mode").in("platform", ["instagram", "facebook"]).order("created_at", { ascending: true }).then(must),
    ctx.db.from("flows").select("id, name, definition").order("created_at", { ascending: false }).limit(200).then(must),
    ctx.db.from("activity_pages").select("id, title, status, locale, ends_at").order("created_at", { ascending: false }).limit(200).then(must),
  ]);
  const now = Date.now();
  return {
    channels,
    pages: pages.map((p) => ({ id: p.id, title: p.title, locale: readLocale(p.locale), open: p.status === "live" && (!p.ends_at || Date.parse(p.ends_at) > now) })),
    flows: flows.map((f) => ({ id: f.id, name: f.name, definition: parseFlowDefinition(f.definition) })),
  };
}
