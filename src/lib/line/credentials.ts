import "server-only";
import { decryptSecret, encryptSecret } from "../crypto";
import type { LineCredentials } from "./client";

// 存在 channel_secrets：加密的是 Channel secret，Channel ID 不是秘密，放在 meta。

export const packCredentials = ({ channelId, secret }: LineCredentials) => ({ access_token_enc: encryptSecret(secret), meta: { channel_id: channelId } });

export function lineCredentials(row: { access_token_enc: string; meta: unknown }): LineCredentials | null {
  const channelId = (row.meta as { channel_id?: unknown } | null)?.channel_id;
  return typeof channelId === "string" ? { channelId, secret: decryptSecret(row.access_token_enc) } : null;
}
