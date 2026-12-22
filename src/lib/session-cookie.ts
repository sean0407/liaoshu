import "server-only";
import { cookies } from "next/headers";

// 登入憑證與註冊用的瀏覽器代號都放在 httpOnly cookie，網頁程式讀不到。

const production = process.env.NODE_ENV === "production";
/** __Host- 開頭的 cookie 只能由這個網域在 HTTPS 下設定，子網域蓋不掉 */
const name = (value: string) => (production ? `__Host-${value}` : value);
const SESSION = name("session");
const BROWSER = name("signup");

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
