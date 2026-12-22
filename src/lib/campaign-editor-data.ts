import "server-only";
import type { AppContext } from "./auth";
import { parseFlowDefinition } from "./flow/types";

/** 活動編輯器需要的選項：這個工作區的社群帳號與私訊流程 */
export async function loadEditorOptions(ctx: AppContext) {
  const [{ data: channels }, { data: flows }] = await Promise.all([
    ctx.supabase.from("channels").select("id, name, platform, mode").order("created_at", { ascending: true }),
    ctx.supabase.from("flows").select("id, name, definition").order("created_at", { ascending: false }).limit(200),
  ]);
  return {
    channels: channels ?? [],
    flows: (flows ?? []).map((f) => ({ id: f.id, name: f.name, definition: parseFlowDefinition(f.definition) })),
  };
}
