import "server-only";
import { timingSafeEqual } from "node:crypto";

/** 請求有沒有帶 Authorization: Bearer <secret>。沒設定密鑰時一律不通過。 */
export function hasBearer(request: Request, secret: string | undefined): boolean {
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
