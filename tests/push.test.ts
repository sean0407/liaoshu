import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encryptPush, pushPublicKey, sendPush, validTarget } from "@/lib/push";

// 通知的加密與送出。範例值來自 RFC 8291 附錄 A。

const b = (value: string) => Buffer.from(value, "base64url");
const RFC = {
  text: "When I grow up, I want to be a watermelon",
  private: b("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
  salt: b("DGv6ra1nlYgDCS1FRnbzlw"),
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

function device() {
  const pair = createECDH("prime256v1");
  pair.generateKeys();
  const auth = randomBytes(16);
  const open = (body: Buffer) => {
    const [salt, sender] = [body.subarray(0, 16), body.subarray(21, 86)];
    const derive = (secret: Buffer, s: Buffer, info: Buffer, n: number) => Buffer.from(hkdfSync("sha256", secret, s, info, n));
    const secret = derive(pair.computeSecret(sender), auth, Buffer.concat([Buffer.from("WebPush: info\0"), pair.getPublicKey(), sender]), 32);
    const decipher = createDecipheriv("aes-128-gcm", derive(secret, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16), derive(secret, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
    decipher.setAuthTag(body.subarray(-16));
    return JSON.parse(Buffer.concat([decipher.update(body.subarray(86, -16)), decipher.final()]).subarray(0, -1).toString());
  };
  return { target: { endpoint: "https://web.push.apple.com/abc", p256dh: pair.getPublicKey().toString("base64url"), auth: auth.toString("base64url") }, open };
}

let key: JsonWebKey;
beforeEach(async () => {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  key = await crypto.subtle.exportKey("jwk", (pair as CryptoKeyPair).privateKey);
  vi.stubEnv("VAPID_PRIVATE_KEY", JSON.stringify(key));
  vi.stubEnv("APP_URL", "https://liaoshu.test");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("手機通知", () => {
  it("加密結果和 RFC 8291 的範例一字不差", () => {
    expect(encryptPush(RFC, RFC.text, RFC).toString("base64url")).toBe(RFC.body);
  });

  it("裝置解得開內容，簽章驗得過，同一段對話用同一個 topic", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => (calls.push({ url, init }), new Response(null, { status: 201 })));
    const { target, open } = device();
    expect(await sendPush(target, { title: "小美在等你回覆" }, "c1")).toBe("sent");
    await sendPush(target, { title: "x" }, "c1");
    expect(open(Buffer.from(calls[0].init.body as Uint8Array))).toEqual({ title: "小美在等你回覆" });
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.topic).toBe((calls[1].init.headers as Record<string, string>).topic);
    expect(headers.topic).toMatch(/^[\w-]{1,32}$/);
    const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(headers.authorization)!;
    expect(k).toBe(pushPublicKey());
    const [head, claims, signature] = jwt.split(".");
    expect(JSON.parse(b(claims).toString())).toMatchObject({ aud: "https://web.push.apple.com", sub: "https://liaoshu.test" });
    const verify = await crypto.subtle.importKey("raw", b(k), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verify, b(signature), Buffer.from(`${head}.${claims}`))).toBe(true);
  });

  it("只送到已知的推播服務", () => {
    const { target } = device();
    const at = (endpoint: string) => validTarget({ ...target, endpoint });
    for (const good of ["https://fcm.googleapis.com/fcm/send/x", "https://web.push.apple.com/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-am3p.notify.windows.com/w/?token=x"]) expect(at(good), good).toBe(true);
    for (const bad of ["http://fcm.googleapis.com/x", "https://127.0.0.1/", "https://fcm.googleapis.com.evil.test/", "https://evilpush.apple.com/", "https://fcm.googleapis.com:8443/x", "https://a@fcm.googleapis.com/x", "x"]) expect(at(bad), bad).toBe(false);
    expect(validTarget({ ...target, auth: "AA" })).toBe(false);
  });

  it("裝置取消後回報 gone；其他錯誤或逾時算失敗；沒設定密鑰就不送", async () => {
    const { target } = device();
    for (const [status, result] of [[410, "gone"], [404, "gone"], [429, "failed"], [500, "failed"]] as const) {
      vi.stubGlobal("fetch", async () => new Response("no", { status }));
      expect(await sendPush(target, {}, "x")).toBe(result);
    }
    vi.stubGlobal("fetch", async () => Promise.reject(new DOMException("t", "TimeoutError")));
    expect(await sendPush(target, {}, "x")).toBe("failed");
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    expect(pushPublicKey()).toBeNull();
    expect(await sendPush(target, {}, "x")).toBe("failed");
  });
});
