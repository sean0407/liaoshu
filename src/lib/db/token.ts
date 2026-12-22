import "server-only";

// 給資料庫看的短效憑證（ES256 JWT）。私鑰只在伺服器的環境變數 AUTH_SIGNING_KEY，
// 資料庫用 /api/auth/jwks 公開的公鑰驗證。

export type TokenClaims = { role: "service_role" } | { role: "authenticated"; sub: string };

/** 只給這個服務的資料庫用，別的服務就算信任同一把公鑰也不會接受 */
const AUDIENCE = "liaoshu-db";
const ALGORITHM = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };

type SigningKey = JsonWebKey & { kid: string };

function readKey(): SigningKey {
  const raw = process.env.AUTH_SIGNING_KEY;
  if (!raw) throw new Error("AUTH_SIGNING_KEY is not set");
  let key: Partial<SigningKey>;
  try {
    key = JSON.parse(raw) as Partial<SigningKey>;
  } catch {
    // 不帶原始錯誤，訊息裡會有私鑰的片段。
    throw new Error("AUTH_SIGNING_KEY is not valid JSON");
  }
  if (key.kty !== "EC" || key.crv !== "P-256" || !key.x || !key.y || !key.d || !key.kid) throw new Error("AUTH_SIGNING_KEY must be a P-256 private JWK with a kid");
  return key as SigningKey;
}

/** 公鑰，可以公開。只挑公開的欄位，不會不小心帶出私鑰。 */
export function publicKeys() {
  const { kty, crv, x, y, kid } = readKey();
  return { keys: [{ kty, crv, x, y, kid, alg: "ES256", use: "sig" }] };
}

let imported: Promise<{ key: CryptoKey; kid: string }> | undefined;

async function importKey() {
  const { kty, crv, x, y, d, kid } = readKey();
  return { key: await crypto.subtle.importKey("jwk", { kty, crv, x, y, d }, ALGORITHM, false, ["sign"]), kid };
}

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

export async function signToken(claims: TokenClaims, seconds: number): Promise<string> {
  imported ??= importKey();
  imported.catch(() => (imported = undefined));
  const { key, kid } = await imported;
  const now = Math.floor(Date.now() / 1000);
  const body = `${encode({ alg: "ES256", typ: "JWT", kid })}.${encode({ ...claims, aud: AUDIENCE, iat: now, exp: now + seconds })}`;
  const signature = await crypto.subtle.sign(ALGORITHM, key, new TextEncoder().encode(body));
  return `${body}.${Buffer.from(signature).toString("base64url")}`;
}
