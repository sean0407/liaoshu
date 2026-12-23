import { randomUUID } from "node:crypto";
import { Client } from "pg";
import type { Database, Json } from "@/lib/database.types";
import { adminDb, userDb, type Db } from "@/lib/db/client";
import type { Email } from "@/lib/email/send";
import { confirmEntry, submitEntry } from "@/lib/pages/entries";
import { pageContentSchema, type PageContent } from "@/lib/pages/types";
import { PLANS, type PlanId } from "@/lib/plans";

// 整合測試共用：本機資料庫連線、測試商家、活動與粉絲。需要先執行 npm run setup。

process.loadEnvFile(".env.local");

export const admin: Db = adminDb();

/** 直接連資料庫（最高權限），用來準備一般連線做不到的狀態。跑完一段就關掉連線。 */
export async function sql<T>(run: (db: Client) => Promise<T>): Promise<T> {
  const db = new Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55622/liaoshu" });
  await db.connect();
  try {
    return await run(db);
  } finally {
    await db.end();
  }
}

/** 把活動改成已經截止。資料庫不准把抽獎的截止時間改到過去，所以在同一筆交易裡暫時關掉那個檢查。 */
export const closePage = (id: string) =>
  sql(async (db) => {
    await db.query("begin");
    await db.query("alter table public.activity_pages disable trigger activity_pages_guard");
    await db.query("update public.activity_pages set ends_at = date_trunc('milliseconds', now() - interval '1 second') where id = $1", [id]);
    await db.query("alter table public.activity_pages enable trigger activity_pages_guard");
    await db.query("commit");
  });

/** 已經驗證過信箱的使用者，以及用他的身分連線 */
export async function createUser(label = "t") {
  const email = `${label}-${randomUUID().slice(0, 8)}@test.local`;
  const { rows } = await sql((db) => db.query<{ id: string }>("insert into accounts.users (email, verified_at) values ($1, now()) returning id", [email]));
  return { userId: rows[0].id, email, client: userDb(rows[0].id) };
}

/** 刪掉使用者和他建立的工作區 */
export async function removeUser(id: string | undefined) {
  if (!id) return;
  await admin.from("workspaces").delete().eq("created_by", id);
  await sql((db) => db.query("delete from accounts.users where id = $1", [id]));
}

export type Tenant = { client: Db; userId: string; email: string; workspaceId: string; ctx: unknown };

/** 方案預設不限活動數，額度由 limits.int.test.ts 用免費版另外測 */
export async function tenant(name = "測試", plan: PlanId = "business"): Promise<Tenant> {
  const { client, userId, email } = await createUser();
  const ws = await client.rpc("create_workspace", { p_name: name });
  if (ws.error) throw ws.error;
  await admin.from("workspaces").update({ plan }).eq("id", ws.data);
  const workspace = { id: ws.data, name, plan };
  return { client, userId, email, workspaceId: ws.data, ctx: { db: client, user: { id: userId, email }, workspace, role: "owner", plan: PLANS[plan] } };
}

export const removeTenant = (t: Tenant | undefined) => removeUser(t?.userId);

export const content = (patch: Partial<Record<keyof PageContent, unknown>> = {}): PageContent =>
  pageContentSchema.parse({
    kind: "claim",
    theme: "leaf",
    organizer: "小安美妝",
    intro: "嗨",
    questions: [{ prompt: "膚質？", options: [{ label: "油", tag: "油肌" }, { label: "乾", tag: "乾肌" }] }],
    giftName: "底妝教學",
    thanks: "拿去用",
    giftUrl: "https://gift.example.com/secret",
    ...patch,
  });

export async function newPage(workspaceId: string, patch: Partial<Database["public"]["Tables"]["activity_pages"]["Insert"]> = {}) {
  const { data, error } = await admin
    .from("activity_pages")
    .insert({ workspace_id: workspaceId, slug: randomUUID().replaceAll("-", "").slice(0, 12), title: "活動", status: "live", content: content() as unknown as NonNullable<Json>, ...patch })
    .select("*")
    .single();
  if (error) throw error;
  return data;
}

export const mails: Email[] = [];
export const send = async (mail: Email) => void mails.push(mail);
export const randomIp = () => `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 250)).join(".")}`;
export const address = () => `fan-${randomUUID().slice(0, 12)}@example.test`;

export async function submit(page: { slug: string; updated_at: string }, email = address(), picks = [0], browser?: string) {
  const result = await submitEntry({ slug: page.slug, revision: page.updated_at, picks, email, consent: true, website: "", browser }, { db: admin, send, ip: randomIp() });
  if (!result.ok) throw new Error(`送出失敗：${result.error}`);
  const [, slug, token] = /\/p\/([a-z0-9]+)\/confirm#([A-Za-z0-9_-]+)/.exec(mails.at(-1)!.text)!;
  return { email, link: { slug, token } };
}

/** 參加活動並點驗證信，回傳粉絲編號 */
export async function join(page: { slug: string; updated_at: string; workspace_id: string }, email = address(), picks = [0]): Promise<string> {
  const { link } = await submit(page, email, picks);
  const result = await confirmEntry(link, admin);
  if (!result.ok) throw new Error(`確認失敗：${result.error}`);
  const { data } = await admin.from("contact_points").select("person_id").eq("workspace_id", page.workspace_id).eq("kind", "email").eq("value", email).single();
  return data!.person_id;
}
