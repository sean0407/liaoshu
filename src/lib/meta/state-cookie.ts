import "server-only";
import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { appUrl } from "../app-url";
import type { Platform } from "./webhook";

// 記住這次授權是誰發起的、要連哪個平台。導回來時代碼要相同，別人才不能把他的帳號塞進你的工作區。

const NAME = "meta_oauth_state";
const PATH = "/api/meta";

export async function writeState(platform: Platform, state: string): Promise<void> {
  const secure = appUrl().startsWith("https://");
  (await cookies()).set(NAME, `${platform}.${state}`, { httpOnly: true, sameSite: "lax", secure, path: PATH, maxAge: 600 });
}

/** 讀出並清掉。代碼不同時回傳 null。 */
export async function takeState(received: string | null): Promise<Platform | null> {
  const jar = await cookies();
  const [platform, expected] = (jar.get(NAME)?.value ?? "").split(".");
  jar.delete({ name: NAME, path: PATH });
  const a = Buffer.from(received ?? "");
  const b = Buffer.from(expected ?? "");
  if (b.length === 0 || a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return platform === "instagram" || platform === "facebook" ? platform : null;
}
