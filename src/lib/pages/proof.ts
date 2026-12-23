import "server-only";
import type { Db } from "../db/client";
import { loadPage } from "./entries";
import { toPublicPage, type PublicPage } from "./types";
import { lineOf } from "./line-entry";
import { winnerContact } from "./lists";

// 抽獎結果的公開證明頁。任何人都看得到，所以得獎者只給遮過的寫法，本人認得出來、別人猜不出是誰。

const first = (value: string) => [...value][0] ?? "";

/** am***@g***.com：網域也遮，公司或個人網域才不會透露是誰 */
export function maskWinner(person: { email: string | null; name: string | null } | null): string | null {
  if (!person) return null;
  if (person.email) {
    const at = person.email.lastIndexOf("@");
    const [local, domain] = [person.email.slice(0, at), person.email.slice(at + 1)];
    return `${local.length > 3 ? local.slice(0, 2) : first(local)}***@${first(domain)}***${domain.slice(domain.lastIndexOf("."))}`;
  }
  return `${first((person.name ?? "").trim())}***`;
}

export type DrawProof = { page: PublicPage; places: number; rounds: { first: boolean; at: string; pool: number; prize: string; rules: string; winners: (string | null)[] }[] };

/** 不是抽獎、還沒上線或不存在時回傳 null；還沒開獎時 rounds 是空的 */
export async function loadProof(db: Db, slug: string): Promise<DrawProof | null> {
  if (!/^[a-z0-9]{6,40}$/.test(slug)) return null;
  const row = await loadPage(db, "slug", slug);
  if (!row) return null;
  const page = toPublicPage({ ...row, line: lineOf(row) !== null });
  if (!page.draw) return null;
  const { data, error } = await db
    .from("page_draws")
    .select("kind, pool, prize, rules, requested, drawn_at, page_draw_winners (position, people (id, display_name, contact_points (kind, value, value_key, opted_out_at, contact_id), page_entries (email_key)))")
    .eq("page_id", row.id)
    .eq("page_draw_winners.people.page_entries.page_id", row.id)
    .order("drawn_at")
    .order("position", { referencedTable: "page_draw_winners" });
  if (error) throw new Error(`無法讀取抽獎結果：${error.message}`);
  return {
    page,
    places: data[0]?.requested ?? page.draw.winners,
    rounds: data.map((draw) => ({
      first: draw.kind === "first",
      at: draw.drawn_at,
      pool: draw.pool,
      prize: draw.prize,
      rules: draw.rules,
      winners: draw.page_draw_winners.map(({ people }) => maskWinner(people && winnerContact(people))),
    })),
  };
}
