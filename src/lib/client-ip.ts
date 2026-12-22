import "server-only";
import { headers } from "next/headers";

/**
 * 訪客的網路位址，用來限制次數。Cloudflare 會覆寫 cf-connecting-ip，訪客改不了；
 * 其他標頭訪客可以自己填，所以不採用。本機沒有這個標頭，大家算同一個來源。
 */
export async function clientIp(): Promise<string> {
  return (await headers()).get("cf-connecting-ip")?.trim() || "unknown";
}
