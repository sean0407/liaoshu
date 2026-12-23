// 準備本機設定：補齊 .env.local 裡缺的項目，並產生本機 PostgREST 用的公開金鑰。已經有的值不會動。
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";

const file = ".env.local";
const text = existsSync(file) ? readFileSync(file, "utf8") : "";
const env = parseEnv(text);
const newJwk = () => generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
const newKey = () => {
  return JSON.stringify({ ...newJwk(), kid: randomBytes(8).toString("hex"), alg: "ES256", use: "sig" });
};
const defaults = {
  APP_URL: () => "http://localhost:3000",
  DATA_API_URL: () => "http://127.0.0.1:55621",
  AUTH_SIGNING_KEY: newKey,
  TOKEN_ENCRYPTION_KEY: () => randomBytes(32).toString("base64"),
  CRON_SECRET: () => randomBytes(32).toString("hex"),
  VAPID_PRIVATE_KEY: () => JSON.stringify(newJwk()),
};
const added = Object.entries(defaults).filter(([name]) => !env[name]).map(([name, make]) => [name, make()]);
if (added.length > 0) {
  const lines = added.map(([name, value]) => `${name}='${value}'`).join("\n");
  writeFileSync(file, `${text}${text && !text.endsWith("\n") ? "\n" : ""}${lines}\n`, { mode: 0o600 });
  console.log(`已在 ${file} 補上：${added.map(([name]) => name).join("、")}`);
}
const { kty, crv, x, y, kid, alg, use } = JSON.parse(env.AUTH_SIGNING_KEY || Object.fromEntries(added).AUTH_SIGNING_KEY);
writeFileSync("db/local/jwks.json", `${JSON.stringify({ keys: [{ kty, crv, x, y, kid, alg, use }] })}\n`);
