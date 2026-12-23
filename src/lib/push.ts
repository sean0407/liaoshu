import "server-only";
import { createCipheriv, createECDH, createHmac, hkdfSync, randomBytes } from "node:crypto";
import { appUrl } from "./app-url";
import { countSubrequest } from "./subrequests";

// 手機與電腦的通知（Web Push）。內容照 RFC 8291 加密，推播服務看不到；身分照 RFC 8292 簽章。
// 網址是瀏覽器給的，等於使用者可以任意填，所以只送到已知的推播服務，不會被拿來連內部網路。

const HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)$/;
const TIMEOUT_MS = 8_000;
/** 手機關機或沒網路時，推播服務最多幫忙留多久 */
const TTL_SECONDS = 24 * 3600;
/** 內容上限，超過會被 Apple 與 Google 拒絕 */
const MAX_BYTES = 3000;

export type PushTarget = { endpoint: string; p256dh: string; auth: string };

/** gone：這台裝置已經取消或移除，紀錄可以刪掉 */
export type PushResult = "sent" | "gone" | "failed";

const bytes = (value: string) => Buffer.from(value, "base64url");

export function validTarget(target: PushTarget): boolean {
  let url: URL;
  try {
    url = new URL(target.endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password || !HOSTS.test(url.hostname) || target.endpoint.length > 1000) return false;
  const key = bytes(target.p256dh);
  return key.length === 65 && key[0] === 4 && bytes(target.auth).length === 16;
}

type VapidKey = { x: string; y: string; d: string };

function vapidKey(): VapidKey | null {
  const raw = process.env.VAPID_PRIVATE_KEY;
  if (!raw) return null;
  try {
    const { kty, crv, x, y, d } = JSON.parse(raw) as Record<string, string>;
    return kty === "EC" && crv === "P-256" && x && y && d ? { x, y, d } : null;
  } catch {
    return null;
  }
}

/** 瀏覽器訂閱時要用的公鑰；沒設定時不開放通知 */
export function pushPublicKey(): string | null {
  const key = vapidKey();
  return key ? Buffer.concat([Buffer.from([4]), bytes(key.x), bytes(key.y)]).toString("base64url") : null;
}

const derive = (secret: Buffer, salt: Buffer, info: Buffer, length: number) => Buffer.from(hkdfSync("sha256", secret, salt, info, length));

/** RFC 8291 的加密。private 與 salt 只有測試會指定。 */
export function encryptPush(target: Pick<PushTarget, "p256dh" | "auth">, text: string, fixed: { private?: Buffer; salt?: Buffer } = {}): Buffer {
  const receiver = bytes(target.p256dh);
  const pair = createECDH("prime256v1");
  if (fixed.private) pair.setPrivateKey(fixed.private);
  else pair.generateKeys();
  const sender = pair.getPublicKey();
  const secret = derive(pair.computeSecret(receiver), bytes(target.auth), Buffer.concat([Buffer.from("WebPush: info\0"), receiver, sender]), 32);
  const salt = fixed.salt ?? randomBytes(16);
  const key = derive(secret, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = derive(secret, salt, Buffer.from("Content-Encoding: nonce\0"), 12);
  const cipher = createCipheriv("aes-128-gcm", key, nonce);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  // 2 代表這是最後一段
  return Buffer.concat([salt, size, Buffer.from([sender.length]), sender, cipher.update(text, "utf8"), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
}

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

async function authorization(endpoint: string): Promise<string> {
  const { x, y, d } = vapidKey()!;
  const algorithm = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x, y, d }, algorithm, false, ["sign"]);
  const body = `${encode({ typ: "JWT", alg: "ES256" })}.${encode({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: appUrl() })}`;
  const signature = Buffer.from(await crypto.subtle.sign(algorithm, key, new TextEncoder().encode(body))).toString("base64url");
  return `vapid t=${body}.${signature}, k=${pushPublicKey()}`;
}

/** topic 相同的通知，手機離線時只留最後一則 */
export async function sendPush(target: PushTarget, payload: object, topic: string): Promise<PushResult> {
  if (!validTarget(target)) return "gone";
  const text = JSON.stringify(payload);
  if (!pushPublicKey() || Buffer.byteLength(text) > MAX_BYTES) return "failed";
  try {
    const headers = {
      authorization: await authorization(target.endpoint),
      "content-encoding": "aes128gcm",
      "content-type": "application/octet-stream",
      ttl: String(TTL_SECONDS),
      urgency: "high",
      topic: createHmac("sha256", "topic").update(topic).digest("base64url").slice(0, 32),
    };
    const body = new Uint8Array(encryptPush(target, text));
    countSubrequest();
    const response = await fetch(target.endpoint, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.ok) return "sent";
    if (response.status === 404 || response.status === 410) return "gone";
    console.error(`[push] ${new URL(target.endpoint).hostname} 回應 ${response.status}：${(await response.text().catch(() => "")).slice(0, 200)}`);
  } catch (err) {
    console.error(`[push] ${new URL(target.endpoint).hostname} 送不出去：`, err instanceof Error ? err.name : err);
  }
  return "failed";
}
