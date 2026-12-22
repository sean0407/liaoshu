// 顧客名單的查詢條件與顯示名稱：名單頁、匯出與收件匣共用。
// 這裡都是純函式，不碰資料庫，方便單獨測試。

type SearchParamValue = string | string[] | undefined;

/** 從 searchParams 取出單一字串（重複的參數取第一個），去掉頭尾空白並限制長度 */
export function readParam(value: SearchParamValue, max = 100): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === "string" ? raw.trim().slice(0, max) : "";
}

/** 頁碼：不是正整數就當第 1 頁 */
export function readPage(value: SearchParamValue, max = 10000): number {
  const n = Number.parseInt(readParam(value, 8), 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, max) : 1;
}

/**
 * 把使用者輸入的搜尋字轉成「包含這段文字」的 LIKE 樣式。
 * - `\`、`%`、`_` 在 LIKE 裡有特殊意義，前面加反斜線變成一般字元。
 * - PostgREST 會把 `*` 一律換成 `%` 而且沒辦法跳脫，所以改成 `_`（代表任意一個字元），
 *   搜尋結果仍然包含真的有 `*` 的資料，只是不會變成「任意長度」的萬用字元。
 */
export function likeContains(input: string): string {
  const escaped = input.replace(/[\\%_]/g, (ch) => `\\${ch}`).replace(/\*/g, "_");
  return `%${escaped}%`;
}

/** 放進 PostgREST `or=(...)` 的值：用雙引號包起來，逗號、括號、句點、冒號就不會被當成語法 */
function quoteLogicValue(value: string): string {
  return `"${value.replace(/[\\"]/g, (ch) => `\\${ch}`)}"`;
}

/** 搜尋條件：帳號、名稱、Email 任一個包含關鍵字。沒有關鍵字時回傳 null。 */
export function contactSearchFilter(q: string): string | null {
  if (!q) return null;
  const pattern = quoteLogicValue(likeContains(q));
  return ["username", "display_name", "email"].map((column) => `${column}.ilike.${pattern}`).join(",");
}

/** 標籤條件：轉成只有一個元素的 Postgres 陣列常值，給 `.contains("tags", ...)` 用 */
export function tagArrayLiteral(tag: string): string {
  return `{"${tag.replace(/[\\"]/g, (ch) => `\\${ch}`)}"}`;
}

export type ContactNameFields = {
  display_name: string | null;
  username: string | null;
  external_user_id: string;
};

/** 顧客顯示名稱：名稱 → @帳號 → 「顧客」加平台 ID 末 4 碼 */
export function contactName(contact: ContactNameFields): string {
  if (contact.display_name) return contact.display_name;
  if (contact.username) return `@${contact.username}`;
  return `顧客 ${contact.external_user_id.slice(-4)}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

/** 組出顧客名單的網址（只帶有值的條件） */
export function contactsHref(base: string, filters: { q?: string; tag?: string; page?: number }): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.tag) params.set("tag", filters.tag);
  if (filters.page && filters.page > 1) params.set("page", String(filters.page));
  const query = params.toString();
  return query ? `${base}?${query}` : base;
}
