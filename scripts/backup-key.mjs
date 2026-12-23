// 產生備份用的一組金鑰。請自己在電腦上執行，不要貼到對話、程式碼或雲端硬碟：
//   node scripts/backup-key.mjs
// 第一行（解密金鑰）存進密碼管理工具，弄丟了就打不開任何備份。第二行（公鑰）設成備份流程的 BACKUP_RECIPIENT，可以公開。
import { generateX25519Identity, identityToRecipient } from "age-encryption";

const identity = await generateX25519Identity();
console.log(`解密金鑰（保密）：${identity}\n公鑰：${await identityToRecipient(identity)}`);
