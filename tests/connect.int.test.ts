import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { decryptSecret } from "@/lib/crypto";
import { connectAccounts } from "@/lib/meta/connect";
import { buildLoginUrl, metaConfigured } from "@/lib/meta/oauth";
import { takeState, writeState } from "@/lib/meta/state-cookie";
import { recentPosts } from "@/lib/meta/posts";
import { withSubrequests } from "@/lib/subrequests";
import { admin, removeTenant, tenant, type Tenant } from "./helpers/db";
import { fakeMeta, liveChannel, metaError, type MetaAnswer } from "./helpers/meta";

// 連結真實帳號。回應格式照官方文件寫，真實帳號還沒驗證過。

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: ({ name }: { name: string }) => void jar.delete(name),
  }),
}));

let a: Tenant;
let b: Tenant;
const id = () => String(Math.floor(Math.random() * 1e15));
beforeAll(async () => {
  [a, b] = await Promise.all([tenant(), tenant()]);
});
afterAll(async () => {
  await removeTenant(a);
  await removeTenant(b);
});
beforeEach(() => {
  for (const [key, value] of Object.entries({ META_APP_ID: "app", META_APP_SECRET: "secret", META_WEBHOOK_VERIFY_TOKEN: "v", META_IG_CONFIG_ID: "ig-config", META_FB_CONFIG_ID: "", APP_URL: "https://liaoshu.test" })) vi.stubEnv(key, value);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const instagram = (accounts: { id: string; username: string }[], more: MetaAnswer = () => undefined): MetaAnswer => (call) =>
  more(call) ??
  (call.path === "/oauth/access_token" ? { json: { access_token: "business-token", expires_in: 5_184_000 } }
  : call.path === "/me" ? { json: { id: "777" } }
  : call.path === "/me/assigned_instagram_accounts" ? { json: { data: accounts } }
  : undefined);
const connect = (t: Tenant, channels: number | null = null, platform: "instagram" | "facebook" = "instagram") => connectAccounts(admin, { id: t.workspaceId, channels }, platform, "code");
const channelOf = async (externalId: string) => (await admin.from("channels").select("*, channel_secrets (*), channel_grants (fb_user_id)").eq("external_id", externalId).maybeSingle()).data;

describe("連結帳號", () => {
  it("兩個平台各用自己的登入設定；缺設定的平台不開放", () => {
    expect([metaConfigured("instagram"), metaConfigured("facebook")]).toEqual([true, false]);
    const url = new URL(buildLoginUrl("instagram", "state-1"));
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ client_id: "app", config_id: "ig-config", state: "state-1", redirect_uri: "https://liaoshu.test/api/meta/callback", prompt: "login" });
  });

  it("Instagram：不需要粉專，選幾個連幾個，權杖加密保存並記下到期日與授權人", async () => {
    const accounts = [{ id: id(), username: "shop_a" }, { id: id(), username: "shop_b" }];
    const calls = fakeMeta(instagram(accounts));
    expect(await connect(a)).toEqual({ result: "connected", connected: 2, limit: 0, taken: 0, failed: 0, more: 0 });
    expect(calls.filter((c) => c.path.endsWith("/subscribed_apps")).map((c) => [c.path, c.query.subscribed_fields])).toEqual(accounts.map((x) => [`/${x.id}/subscribed_apps`, "comments,live_comments,messages,messaging_postbacks"]));
    const row = (await channelOf(accounts[0].id))!;
    expect(row).toMatchObject({ platform: "instagram", status: "connected", username: "shop_a", channel_grants: [{ fb_user_id: "777" }] });
    const secret = [row.channel_secrets].flat()[0]!;
    expect(secret.access_token_enc).not.toContain("business-token");
    expect(decryptSecret(secret.access_token_enc)).toBe("business-token");
    expect(Date.parse(secret.token_expires_at!)).toBeGreaterThan(Date.now() + 50 * 86_400_000);
    // 再連一次是更新，不會多出一筆
    expect(await connect(a)).toMatchObject({ connected: 2 });
  });

  it("Facebook：用每個粉專自己的權杖", async () => {
    const page = id();
    fakeMeta((call) =>
      call.path === "/oauth/access_token" ? { json: { access_token: "user-token" } }
      : call.path === "/me" ? { json: { id: "888" } }
      : call.path === "/me/accounts" ? { json: { data: [{ id: page, name: "小安粉專", access_token: "page-token" }, { id: id(), name: "沒有權限的粉專" }] } }
      : undefined,
    );
    expect(await connect(a, null, "facebook")).toMatchObject({ connected: 1, failed: 0 });
    const row = (await channelOf(page))!;
    expect(decryptSecret([row.channel_secrets].flat()[0]!.access_token_enc)).toBe("page-token");
  });

  it("Facebook 換不到長效權杖時不連結，不會連上一兩個小時就失效", async () => {
    fakeMeta((call) => (call.path !== "/oauth/access_token" ? { json: { id: "1" } } : call.query.grant_type ? metaError(1) : { json: { access_token: "short", expires_in: 3600 } }));
    expect(await connect(a, null, "facebook")).toEqual({ result: "token-failed" });
  });

  it("別的工作區已經連的帳號不會被搶走；超過方案上限的不連", async () => {
    const taken = { id: id(), username: "taken" };
    fakeMeta(instagram([taken]));
    await connect(b);
    fakeMeta(instagram([taken]));
    expect(await connect(a)).toMatchObject({ connected: 0, taken: 1 });
    expect((await channelOf(taken.id))!.workspace_id).toBe(b.workspaceId);
    fakeMeta(instagram([{ id: id(), username: "x" }, { id: id(), username: "y" }]));
    expect(await connect(b, 2)).toMatchObject({ connected: 1, limit: 1 });
  });

  it("訂閱失敗的帳號留著並說明原因；一個都沒選、讀不到、權杖換不到各有說法", async () => {
    const account = { id: id(), username: "nosub" };
    fakeMeta(instagram([account], (call) => (call.path.endsWith("/subscribed_apps") ? metaError(200, "缺少權限") : undefined)));
    expect(await connect(a)).toMatchObject({ connected: 0, failed: 1 });
    expect(await channelOf(account.id)).toMatchObject({ status: "error", status_detail: "無法訂閱事件通知：缺少權限" });
    fakeMeta(instagram([]));
    expect(await connect(a)).toEqual({ result: "no-accounts" });
    fakeMeta(instagram([], (call) => (call.path === "/me/assigned_instagram_accounts" ? metaError(200) : undefined)));
    expect(await connect(a)).toEqual({ result: "failed" });
    const calls = fakeMeta(() => metaError(100));
    expect(await connect(a)).toEqual({ result: "token-failed" });
    expect(calls.map((c) => c.query.redirect_uri)).toEqual([undefined, "https://liaoshu.test/api/meta/callback"]);
  });

  it("帳號很多時不超過一次能用的連線次數，剩下的說明還沒處理", async () => {
    fakeMeta(instagram(Array.from({ length: 9 }, (_, i) => ({ id: id(), username: `many_${i}` }))));
    const result = await withSubrequests(() => connect(a), 45);
    if (result.result !== "connected") throw new Error(result.result);
    expect(result.connected).toBeGreaterThan(2);
    expect(result.more).toBe(9 - result.connected);
  });

  it("授權的帳號分好幾頁時全部讀完；沒連完的再授權一次會先接著做", async () => {
    const accounts = Array.from({ length: 7 }, (_, i) => ({ id: id(), username: `p_${i}` }));
    fakeMeta(
      instagram([], (call) =>
        call.path !== "/me/assigned_instagram_accounts" ? undefined
        : call.query.after ? { json: { data: accounts.slice(4) } }
        : { json: { data: accounts.slice(0, 4), paging: { next: "https://graph.facebook.com/next", cursors: { after: "x" } } } },
      ),
    );
    let left = accounts.length;
    for (let round = 0; round < 5 && left > 0; round += 1) {
      const result = await withSubrequests(() => connect(a), 45);
      if (result.result !== "connected") throw new Error(result.result);
      const { count } = await admin.from("channels").select("id", { count: "exact", head: true }).in("external_id", accounts.map((x) => x.id)).eq("status", "connected");
      left = accounts.length - count!;
    }
    expect(left).toBe(0);
  });

  it("授權途中換了登入帳號或工作區，回來時不接", async () => {
    const at = (owner: string, state = "s1") => takeState(state, owner);
    await writeState("instagram", "s1", "u1:w1");
    expect(await at("u2:w2")).toBeNull();
    // 不管成不成功都只能用一次
    expect(await at("u1:w1")).toBeNull();
    await writeState("instagram", "s1", "u1:w1");
    expect(await at("u1:w1", "s2")).toBeNull();
    await writeState("facebook", "s1", "u1:w1");
    expect(await at("u1:w1")).toBe("facebook");
  });
});

describe("挑貼文", () => {
  it("列出最近的貼文；讀不到時回傳 null；模擬帳號有固定的幾篇", async () => {
    const channel = await liveChannel(a.workspaceId);
    fakeMeta((call) => (call.path === `/${channel.external_id}/media` ? { json: { data: [{ id: "1", caption: "新品\n上市", timestamp: "2026-12-01T00:00:00+0000" }, { id: "2" }] } } : undefined));
    const target = { ...channel, platform: "instagram" as const };
    expect(await recentPosts(admin, target)).toEqual([{ id: "1", text: "新品 上市", at: "2026-12-01T00:00:00+0000" }, { id: "2", text: "", at: null }]);
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    fakeMeta(() => metaError(190));
    expect(await recentPosts(admin, target)).toBeNull();
    expect(await recentPosts(admin, { ...target, mode: "simulated", external_id: randomUUID() })).toHaveLength(3);
  });
});
