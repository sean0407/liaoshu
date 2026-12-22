import { z } from "zod";
import { httpUrl } from "../flow/types";

export const BROADCAST_MAX = { text: 1000, email: 5000, subject: 100, address: 200, button: 20 } as const;

export const broadcastButton = z.object({ title: z.string().trim().min(1).max(BROADCAST_MAX.button), url: httpUrl });
export type BroadcastButton = z.infer<typeof broadcastButton>;

export const readButton = (value: unknown): BroadcastButton | null => broadcastButton.safeParse(value).data ?? null;

/** 這個月還剩幾則 LINE 額度。null 是沒有上限 */
export type LineQuota = { limit: number | null; used: number };
export const quotaLeft = (quota: LineQuota) => (quota.limit === null ? null : Math.max(0, quota.limit - quota.used));
