import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";

/** Workers 上的綁定；不是在 Workers 上執行時是 null */
export function workerEnv<T>(): T | null {
  try {
    return getCloudflareContext().env as T;
  } catch {
    return null;
  }
}
