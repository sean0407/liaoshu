import "server-only";
import { cookies } from "next/headers";

// 登入憑證與註冊用的瀏覽器代號都放在 httpOnly cookie，網頁程式讀不到。

const production = process.env.NODE_ENV === "production";
/** __Host- 開頭的 cookie 只能由這個網域在 HTTPS 下設定，子網域蓋不掉 */
const name = (value: string) => (production ? `__Host-${value}` : value);
const SESSION = name("session");
const BROWSER = name("signup");

/** 從留言後的私訊打開活動頁時領走的代碼，只在那個活動的網址下送出，所以不能用 __Host- */
const FROM = production ? "__Secure-from" : "from";
const ENTRY = production ? "__Secure-entry" : "entry";

/** 平台管理搜尋客戶的關鍵字，常常是信箱，不放在網址 */
const SEARCH = production ? "__Secure-admin-search" : "admin-search";

const options = { httpOnly: true, secure: production, sameSite: "lax", path: "/" } as const;

export const sessionCookie = {
  read: async () => (await cookies()).get(SESSION)?.value,
  /** 期限由資料庫決定（30 天沒用就失效），cookie 只要夠久 */
  write: async (token: string) => void (await cookies()).set(SESSION, token, { ...options, maxAge: 400 * 86400 }),
  clear: async () => void (await cookies()).delete({ name: SESSION, ...options }),
};

export const browserCookie = {
  read: async () => (await cookies()).get(BROWSER)?.value,
  write: async (token: string) => void (await cookies()).set(BROWSER, token, { ...options, maxAge: 2 * 86400 }),
  clear: async () => void (await cookies()).delete({ name: BROWSER, ...options }),
};

/** 用 Email 送出活動的瀏覽器。點驗證信的是同一個瀏覽器，才能確定是本人，可以把他的 LINE 接上來。 */
export const entryCookie = {
  read: async () => (await cookies()).get(ENTRY)?.value,
  write: async (slug: string, token: string) => void (await cookies()).set(ENTRY, token, { ...options, path: `/p/${slug}`, maxAge: 2 * 86400 }),
};

/** 同一個瀏覽器可能從好幾個帳號的私訊打開同一個活動，所以留最近幾個，新的在前面 */
export const fromCookie = {
  read: async () => ((await cookies()).get(FROM)?.value ?? "").split(".").filter(Boolean),
  add: async (slug: string, claim: string) => {
    const claims = [claim, ...(await fromCookie.read())].slice(0, 5);
    (await cookies()).set(FROM, claims.join("."), { ...options, path: `/p/${slug}`, maxAge: 7 * 86400 });
  },
};

export const adminSearchCookie = {
  read: async () => (await cookies()).get(SEARCH)?.value ?? "",
  write: async (q: string) => void (await cookies()).set(SEARCH, q, { ...options, path: "/admin", maxAge: q ? 3600 : 0 }),
};
