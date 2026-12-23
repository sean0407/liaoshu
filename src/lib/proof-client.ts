import type { Challenge } from "./proof-of-work";

// 在瀏覽器解防機器人的小題目，見 proof-of-work.ts。

const BATCH = 32;
/** 題目一小時有效，快過期就重算 */
const FRESH_MS = 50 * 60_000;

async function solve(scope: string): Promise<{ answer: string; at: number }> {
  const at = Date.now();
  const response = await fetch(`/api/challenge?for=${encodeURIComponent(scope)}`, { cache: "no-store" });
  if (!response.ok) throw new Error("無法取得題目");
  const { salt, target, range, iterations, signature }: Challenge = await response.json();
  const encoder = new TextEncoder();
  const wanted = target.match(/../g)!.map((byte) => parseInt(byte, 16));
  const key = await crypto.subtle.importKey("raw", encoder.encode(salt), "PBKDF2", false, ["deriveBits"]);
  const derive = (n: number) => crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: encoder.encode(String(n)), iterations }, key, 256);
  for (let from = 0; from < range; from += BATCH) {
    const digests = await Promise.all(Array.from({ length: Math.min(BATCH, range - from) }, (_, i) => derive(from + i)));
    const hit = digests.findIndex((digest) => {
      const bytes = new Uint8Array(digest);
      return wanted.every((byte, i) => bytes[i] === byte);
    });
    if (hit >= 0) return { answer: `${salt}${from + hit}.${signature}`, at };
  }
  throw new Error("題目沒有答案");
}

const ready = new Map<string, ReturnType<typeof solve>>();

/** 先在背景算好，送出時就不用等 */
export function prepareProof(scope: string): void {
  if (ready.has(scope)) return;
  const pending = solve(scope);
  ready.set(scope, pending);
  // 沒算成功就丟掉，送出時再算一次
  pending.catch(() => ready.delete(scope));
}

/** 拿答案，拿過就作廢 */
export async function takeProof(scope: string): Promise<string> {
  const prepared = ready.get(scope);
  ready.delete(scope);
  const solved = await prepared?.catch(() => null);
  return (solved && Date.now() - solved.at < FRESH_MS ? solved : await solve(scope)).answer;
}
