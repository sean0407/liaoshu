import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { contactName, contactSearchFilter, likeContains, readPage, readParam, tagArrayLiteral } from "@/lib/contact-list";
import type { Database } from "@/lib/database.types";

// 顧客名單的搜尋與標籤篩選：確認使用者輸入的特殊字元不會破壞查詢語法，也不會被當成萬用字元。
// 後半段是整合測試，用登入者身分（受 RLS 限制）對本機 Supabase 查詢。需要先執行 supabase start。

process.loadEnvFile(".env.local");

type Db = SupabaseClient<Database>;
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const admin: Db = createClient<Database>(url, process.env.SUPABASE_SECRET_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

describe("查詢條件的純函式", () => {
  it("LIKE 的特殊字元會被跳脫，* 改成單一字元", () => {
    expect(likeContains("50%_\\")).toBe("%50\\%\\_\\\\%");
    expect(likeContains("a*b")).toBe("%a_b%");
  });

  it("搜尋條件用雙引號包住，引號與反斜線再跳脫一次", () => {
    expect(contactSearchFilter("")).toBeNull();
    expect(contactSearchFilter('a,"b')).toBe(
      'username.ilike."%a,\\"b%",display_name.ilike."%a,\\"b%",email.ilike."%a,\\"b%"',
    );
  });

  it("標籤轉成單一元素的陣列常值", () => {
    expect(tagArrayLiteral("VIP")).toBe('{"VIP"}');
    expect(tagArrayLiteral('a,"b\\')).toBe('{"a,\\"b\\\\"}');
  });

  it("讀取網址參數", () => {
    expect(readParam(["  x  ", "y"])).toBe("x");
    expect(readParam(undefined)).toBe("");
    expect(readParam("abcdef", 3)).toBe("abc");
    expect(readPage("3")).toBe(3);
    expect(readPage("0")).toBe(1);
    expect(readPage("-2")).toBe(1);
    expect(readPage("abc")).toBe(1);
    expect(readPage(undefined)).toBe(1);
  });

  it("顧客顯示名稱的順序：名稱、@帳號、末 4 碼", () => {
    expect(contactName({ display_name: "小美", username: "mei", external_user_id: "123456" })).toBe("小美");
    expect(contactName({ display_name: null, username: "mei", external_user_id: "123456" })).toBe("@mei");
    expect(contactName({ display_name: null, username: null, external_user_id: "123456" })).toBe("顧客 3456");
  });
});

describe("對資料庫實際查詢", () => {
  let client: Db;
  let userId: string;
  let workspaceId: string;

  const USERNAMES = ["a,b", "a)b(c", 'say "hi"', "100%", "a_b", "axb", "back\\slash", "a*b", "ayyb", "dot.colon:x", "plain"];
  const TAGGED: Record<string, string[]> = {
    "a,b": ["a,b"],
    axb: ["a", "b"],
    'say "hi"': ['x"y'],
    "back\\slash": ["back\\slash", "{}"],
    plain: ["VIP", "團購"],
  };

  beforeAll(async () => {
    const email = `contacts-${randomUUID().slice(0, 8)}@test.local`;
    const password = `pw-${randomUUID()}`;
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error || !created.data.user) throw new Error(created.error?.message ?? "createUser failed");
    userId = created.data.user.id;

    client = createClient<Database>(url, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const signIn = await client.auth.signInWithPassword({ email, password });
    if (signIn.error) throw new Error(signIn.error.message);
    const ws = await client.rpc("create_workspace", { p_name: "顧客名單測試" });
    if (ws.error || !ws.data) throw new Error(ws.error?.message ?? "create_workspace failed");
    workspaceId = ws.data;

    const channel = await admin
      .from("channels")
      .insert({ workspace_id: workspaceId, platform: "instagram", mode: "simulated", external_id: `sim_${randomUUID()}`, name: "測試帳號" })
      .select("id")
      .single();
    if (channel.error || !channel.data) throw new Error(channel.error?.message);

    const inserted = await admin.from("contacts").insert([
      ...USERNAMES.map((username, index) => ({
        workspace_id: workspaceId,
        channel_id: channel.data.id,
        external_user_id: `u_${index}`,
        username,
        display_name: null,
        email: null,
        tags: TAGGED[username] ?? [],
      })),
      {
        workspace_id: workspaceId,
        channel_id: channel.data.id,
        external_user_id: "u_named",
        username: "mei",
        display_name: "陳小美",
        email: "Mei.Chen@example.com",
        tags: [],
      },
    ]);
    if (inserted.error) throw new Error(inserted.error.message);
  });

  afterAll(async () => {
    if (workspaceId) await admin.from("workspaces").delete().eq("id", workspaceId);
    if (userId) await admin.auth.admin.deleteUser(userId);
  });

  async function search(q: string): Promise<string[]> {
    const { data, error } = await client.from("contacts").select("username").or(contactSearchFilter(q)!);
    if (error) throw new Error(`搜尋「${q}」失敗：${error.message}`);
    return data.map((row) => row.username ?? "").sort();
  }

  async function byTag(tag: string): Promise<string[]> {
    const { data, error } = await client.from("contacts").select("username").contains("tags", tagArrayLiteral(tag));
    if (error) throw new Error(`標籤「${tag}」失敗：${error.message}`);
    return data.map((row) => row.username ?? "").sort();
  }

  it("逗號、括號、句點、冒號、引號都當成一般文字", async () => {
    expect(await search("a,b")).toEqual(["a,b"]);
    expect(await search("a)b(c")).toEqual(["a)b(c"]);
    expect(await search(")b(")).toEqual(["a)b(c"]);
    expect(await search('"hi"')).toEqual(['say "hi"']);
    expect(await search('"')).toEqual(['say "hi"']);
    expect(await search("dot.colon:x")).toEqual(["dot.colon:x"]);
    expect(await search(".colon:")).toEqual(["dot.colon:x"]);
  });

  it("百分號、底線、反斜線不會變成萬用字元", async () => {
    expect(await search("100%")).toEqual(["100%"]);
    expect(await search("%")).toEqual(["100%"]);
    expect(await search("a_b")).toEqual(["a_b"]);
    expect(await search("_")).toEqual(["a_b"]);
    expect(await search("\\")).toEqual(["back\\slash"]);
    expect(await search("back\\slash")).toEqual(["back\\slash"]);
  });

  it("星號只代表一個字元，不會變成任意長度的萬用字元", async () => {
    const found = await search("a*b");
    expect(found).toContain("a*b");
    expect(found).not.toContain("ayyb");
    expect(found).not.toContain("plain");
  });

  it("想夾帶額外條件的輸入不會改變查詢", async () => {
    expect(await search("),id.not.is.null")).toEqual([]);
    expect(await search('%",id.not.is.null,username.ilike."%')).toEqual([]);
    expect(await search('x",username.not.is.null,email.ilike."x')).toEqual([]);
    expect(await search("x)&select=*")).toEqual([]);
  });

  it("名稱與 Email 也搜得到，不分大小寫", async () => {
    expect(await search("小美")).toEqual(["mei"]);
    expect(await search("mei.chen@EXAMPLE")).toEqual(["mei"]);
    expect(await search("MEI")).toEqual(["mei"]);
  });

  it("標籤要完全相同才算，特殊字元當成一般文字", async () => {
    expect(await byTag("a,b")).toEqual(["a,b"]);
    expect(await byTag("a")).toEqual(["axb"]);
    expect(await byTag('x"y')).toEqual(['say "hi"']);
    expect(await byTag("back\\slash")).toEqual(["back\\slash"]);
    expect(await byTag("{}")).toEqual(["back\\slash"]);
    expect(await byTag("團購")).toEqual(["plain"]);
    expect(await byTag("VI")).toEqual([]);
    expect(await byTag('VIP","團購')).toEqual([]);
  });

  it("搜尋和標籤可以一起用", async () => {
    const { data, error } = await client
      .from("contacts")
      .select("username")
      .or(contactSearchFilter("a")!)
      .contains("tags", tagArrayLiteral("VIP"));
    expect(error).toBeNull();
    expect(data?.map((row) => row.username)).toEqual(["plain"]);
  });
});
