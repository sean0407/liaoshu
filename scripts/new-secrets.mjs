// 產生正式環境的密鑰，直接交給 wrangler，不會顯示在畫面上，也不會存成檔案：
//   node scripts/new-secrets.mjs | npx wrangler secret bulk
// 只在第一次部署時執行。之後重跑會換掉密鑰：已連結的社群帳號要重新連結，寄出去的連結也會失效，手機通知要重新開啟。
import { generateKeyPairSync, randomBytes } from "node:crypto";

if (process.stdout.isTTY) {
  console.error("請接在 wrangler 前面執行，密鑰才不會顯示出來：node scripts/new-secrets.mjs | npx wrangler secret bulk");
  process.exit(1);
}
const newJwk = () => generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
process.stdout.write(
  JSON.stringify({
    AUTH_SIGNING_KEY: JSON.stringify({ ...newJwk(), kid: randomBytes(8).toString("hex"), alg: "ES256", use: "sig" }),
    TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    CRON_SECRET: randomBytes(32).toString("hex"),
    VAPID_PRIVATE_KEY: JSON.stringify(newJwk()),
  }),
);
