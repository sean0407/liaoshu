/** 對外網址（信件連結、Meta 授權導回用），結尾不含斜線。執行時才讀，換網址不用重新建置。 */
export function appUrl(): string {
  const url = process.env.APP_URL;
  // 正式環境漏設時要馬上看得出來，不能寄出指向 localhost 的信。
  if (!url && process.env.NODE_ENV === "production") throw new Error("APP_URL is not set");
  return (url || "http://localhost:3000").replace(/\/+$/, "");
}
