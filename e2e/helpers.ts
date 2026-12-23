import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test as base, type BrowserContext, type Page } from "@playwright/test";
import { Client } from "pg";
import { baseURL } from "../playwright.config";

const DATABASE = "postgres://postgres:postgres@127.0.0.1:55622/liaoshu";
const MAILBOX = "http://127.0.0.1:55624";

/** 每個測試當成不同的網路來源，才不會共用次數限制 */
export const test = base.extend({
  extraHTTPHeaders: async ({}, provide) => {
    const [a, b, c] = randomBytes(3);
    await provide({ "cf-connecting-ip": `10.${a}.${b}.${c}` });
  },
});

export async function sql<T>(run: (db: Client) => Promise<T>): Promise<T> {
  const db = new Client({ connectionString: DATABASE });
  await db.connect();
  try {
    return await run(db);
  } finally {
    await db.end();
  }
}

export const newEmail = (label = "e2e") => `${label}-${randomUUID().slice(0, 12)}@example.test`;

/** 直接建立登入狀態，省去每個測試都跑一次註冊 */
export async function signInAs(context: BrowserContext, userId: string) {
  const token = randomBytes(32).toString("base64url");
  await sql((db) => db.query("insert into accounts.sessions (token_hash, user_id) values ($1, $2)", [createHash("sha256").update(token).digest("hex"), userId]));
  await context.addCookies([{ name: "__Host-session", value: token, url: baseURL.replace("http:", "https:"), secure: true, httpOnly: true, sameSite: "Lax" }]);
}

/** 平台管理員要開啟兩步驟驗證才進得了 /admin。這裡只要「已開啟」，不會真的拿來輸入驗證碼。 */
export const turnOnTwoStep = (db: Client, userId: string) => db.query("insert into accounts.second_factors (user_id, secret_enc, enabled_at) values ($1, 'test', now())", [userId]);

/** 等這個信箱收到信，回傳信裡指向網站的連結 */
export async function mailLink(to: string, subject: RegExp, pattern = /https?:\/\/\S+/): Promise<string> {
  let link = "";
  await expect(async () => {
    const search = await (await fetch(`${MAILBOX}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)).json();
    const found = search.messages.find((m: { Subject: string }) => subject.test(m.Subject));
    expect(found, `${to} 沒收到「${subject.source}」`).toBeTruthy();
    const { Text } = await (await fetch(`${MAILBOX}/api/v1/message/${found.ID}`)).json();
    link = pattern.exec(Text)![0];
  }).toPass({ timeout: 15_000 });
  expect(link.startsWith(baseURL)).toBe(true);
  return link;
}

/** 信的 HTML 內容，用來看版面 */
export async function mailHtml(to: string, subject: RegExp): Promise<string> {
  const search = await (await fetch(`${MAILBOX}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)).json();
  const found = search.messages.find((m: { Subject: string }) => subject.test(m.Subject));
  return (await (await fetch(`${MAILBOX}/api/v1/message/${found.ID}`)).json()).HTML;
}

/** 找出超出畫面的東西，以及被擠成一行一兩個字的文字 */
export async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const width = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > width) problems.push(`整頁可以橫向捲動：${document.documentElement.scrollWidth} > ${width}`);
    const scrolls = (el: Element | null): boolean => !!el && el !== document.body && (/(auto|scroll|hidden|clip)/.test(getComputedStyle(el).overflowX) || scrolls(el.parentElement));
    for (const el of document.body.querySelectorAll<HTMLElement>("*")) {
      const box = el.getBoundingClientRect();
      // 沒顯示的，以及只給螢幕閱讀器的（1px）不算
      if (box.width <= 1 || box.height <= 1 || getComputedStyle(el).visibility === "hidden") continue;
      const name = `<${el.tagName.toLowerCase()} class="${(el.getAttribute("class") ?? "").slice(0, 60)}"> ${(el.textContent ?? "").trim().slice(0, 24)}`;
      if (box.right > width + 1 && !scrolls(el.parentElement)) problems.push(`超出右邊 ${Math.round(box.right - width)}px：${name}`);
      const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim()).join("");
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (text.length >= 5 && box.width < size * 2.6 && box.height > size * 3) problems.push(`文字被擠成直排：${name}`);
    }
    return problems.slice(0, 12);
  });
}

/** 剛驗證完信箱、還沒取名字的新帳號 */
export const newUser = () =>
  sql(async (db) => (await db.query<{ id: string }>("insert into accounts.users (email, verified_at) values ($1, now()) returning id", [newEmail("shop")])).rows[0].id);

/** 已經驗證過信箱、有一個工作區的新商家 */
export async function newTenant(name: string) {
  return sql(async (db) => {
    const user = await db.query<{ id: string; email: string }>("insert into accounts.users (email, verified_at) values ($1, now()) returning id, email", [newEmail("shop")]);
    const userId = user.rows[0].id;
    const workspace = await db.query<{ id: string }>("insert into workspaces (name, created_by) values ($1, $2) returning id", [name, userId]);
    await db.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'owner')", [workspace.rows[0].id, userId]);
    return { userId, email: user.rows[0].email, workspaceId: workspace.rows[0].id };
  });
}
