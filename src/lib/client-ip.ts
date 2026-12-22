import "server-only";
import { headers } from "next/headers";

/**
 * 訪客的網路位址，用來限制次數。Cloudflare 會覆寫 cf-connecting-ip，訪客改不了；
 * 其他標頭訪客可以自己填，所以不採用。本機沒有這個標頭，大家算同一個來源。
 */
export async function clientIp(): Promise<string> {
  const ip = (await headers()).get("cf-connecting-ip")?.trim();
  // 正式環境拿不到時，所有人會共用同一個次數上限，一個人就能擋住全部的人。
  if (!ip && process.env.NODE_ENV === "production") console.warn("[client-ip] 沒有 cf-connecting-ip，次數限制會把所有人算成同一個來源");
  return ip || "unknown";
}
