import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";
import type { Database, Json } from "@/lib/database.types";
import type { Email } from "@/lib/email/send";
import { confirmEntry, submitEntry } from "@/lib/pages/entries";
import { pageContentSchema, type PageContent } from "@/lib/pages/types";

// 整合測試共用：本機 Supabase 連線、測試商家、活動與粉絲。需要先 supabase start。

process.loadEnvFile(".env.local");

export type Db = SupabaseClient<Database>;
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const options = { auth: { persistSession: false, autoRefreshToken: false } };
export const admin: Db = createClient<Database>(url, process.env.SUPABASE_SECRET_KEY!, options);

/** 把活動改成已經截止。資料庫不准把抽獎的截止時間改到過去，所以在同一筆交易裡暫時關掉那個檢查。 */
export async function closePage(id: string) {
  const db = new Client({ connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:55622/postgres" });
  await db.connect();
  try {
    await db.query("begin");
    await db.query("alter table public.activity_pages disable trigger activity_pages_guard");
    await db.query("update public.activity_pages set ends_at = date_trunc('milliseconds', now() - interval '1 second') where id = $1", [id]);
    await db.query("alter table public.activity_pages enable trigger activity_pages_guard");
    await db.query("commit");
  } finally {
    await db.end();
  }
}

export type Tenant = { client: Db; userId: string; workspaceId: string; ctx: unknown };

export async function tenant(name = "測試"): Promise<Tenant> {
  const email = `t-${randomUUID().slice(0, 8)}@test.local`;
  const password = `pw-${randomUUID()}`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const client = createClient<Database>(url, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, options);
  const login = await client.auth.signInWithPassword({ email, password });
  if (login.error) throw login.error;
  const ws = await client.rpc("create_workspace", { p_name: name });
  if (ws.error) throw ws.error;
  const workspace = { id: ws.data, name, plan: "free" };
  return { client, userId: data.user.id, workspaceId: ws.data, ctx: { supabase: client, user: { id: data.user.id, email }, workspace, role: "owner" } };
}

export async function removeTenant(t: Tenant | undefined) {
  if (!t) return;
  await admin.from("workspaces").delete().eq("id", t.workspaceId);
  await admin.auth.admin.deleteUser(t.userId);
}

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

export async function submit(page: { slug: string; updated_at: string }, email = address(), picks = [0]) {
  const result = await submitEntry({ slug: page.slug, revision: page.updated_at, picks, email, consent: true, website: "" }, { db: admin, send, ip: randomIp() });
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
