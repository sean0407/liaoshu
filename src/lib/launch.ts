import "server-only";
import { analyticsReady, monitorSeen, siteStatus } from "./analytics";
import { LEGAL_READY } from "./brand";
import type { Db } from "./db/client";
import { mailReady, newsletterReady } from "./email/send";
import { metaConfigured } from "./meta/oauth";
import { BACKUP_LATE_MS, MONITOR_LATE_MINUTES } from "./ops";
import { pushPublicKey } from "./push";
import { officialUrl } from "./site";

// 正式公開（開放搜尋收錄）前，網站自己看得出來的項目。說明文字與「從外面才看得到」的項目在 scripts/launch-check.mjs。

export type LaunchState = {
  /** 已經開放收錄了 */
  open: boolean;
  /** 必要的項目，全部是 true 才能開放收錄 */
  required: Record<"legal" | "mail" | "cron" | "monitor" | "backup" | "admin" | "twoStep", boolean>;
  /** 沒有也能公開，但那個功能不會開放 */
  optional: Record<"newsletter" | "push" | "instagram" | "facebook" | "threads" | "ai", boolean>;
};

/** 讀不到就當作沒做到：寧可多查一次，不能誤以為好了 */
const passes = (check: () => Promise<boolean>) =>
  check().catch((err: unknown) => {
    console.error("[launch] 讀不到：", err instanceof Error ? err.message : err);
    return false;
  });

export async function launchState(db: Db, now = new Date()): Promise<LaunchState> {
  const [cron, monitor, facts] = await Promise.all([
    passes(async () => analyticsReady() && (await siteStatus()).cron === "ok"),
    passes(async () => analyticsReady() && (await monitorSeen(MONITOR_LATE_MINUTES))),
    db.rpc("launch_facts").single(),
  ]);
  if (facts.error) throw new Error(`無法讀取資料庫：${facts.error.message}`);
  const { backup_at, admins, admins_two_step } = facts.data;
  return {
    open: officialUrl() !== null,
    required: {
      legal: LEGAL_READY,
      mail: mailReady(),
      cron,
      monitor,
      backup: Boolean(backup_at) && now.getTime() - Date.parse(backup_at) <= BACKUP_LATE_MS,
      admin: admins > 0,
      twoStep: admins > 0 && admins_two_step === admins,
    },
    optional: {
      newsletter: newsletterReady(),
      push: pushPublicKey() !== null,
      instagram: metaConfigured("instagram"),
      facebook: metaConfigured("facebook"),
      threads: metaConfigured("threads"),
      ai: Boolean(process.env.ANTHROPIC_API_KEY),
    },
  };
}
