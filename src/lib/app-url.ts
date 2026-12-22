/** 對外網址（驗證信、Meta 授權導回用），結尾不含斜線 */
export function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
}
