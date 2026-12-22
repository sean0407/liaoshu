import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseSignedRequest } from "@/lib/meta/deletion";

const SECRET = "test-app-secret";

function sign(payload: Record<string, unknown>, secret = SECRET): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", secret).update(body).digest("base64url");
  return `${sig}.${body}`;
}

describe("Meta 資料刪除的 signed_request", () => {
  const now = new Date("2026-12-07T00:00:00Z");
  const issued = Math.floor(now.getTime() / 1000) - 60;

  it("簽章正確時取出使用者 ID（數字型別的 ID 也接受）", () => {
    expect(parseSignedRequest(sign({ algorithm: "HMAC-SHA256", user_id: "1234567890", issued_at: issued }), SECRET, now)).toEqual({
      user_id: "1234567890",
      issued_at: issued,
    });
    expect(parseSignedRequest(sign({ algorithm: "hmac-sha256", user_id: 42, issued_at: issued }), SECRET, now)?.user_id).toBe("42");
  });

  it("太舊或沒有時間的請求不接受", () => {
    expect(parseSignedRequest(sign({ algorithm: "HMAC-SHA256", user_id: "1", issued_at: issued - 2 * 86400 }), SECRET, now)).toBeNull();
    expect(parseSignedRequest(sign({ algorithm: "HMAC-SHA256", user_id: "1", issued_at: issued + 3600 }), SECRET, now)).toBeNull();
    expect(parseSignedRequest(sign({ algorithm: "HMAC-SHA256", user_id: "1" }), SECRET, now)).toBeNull();
  });

  it("內容被竄改時拒絕", () => {
    const [sig] = sign({ algorithm: "HMAC-SHA256", user_id: "1", issued_at: issued }).split(".");
    const forged = Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", user_id: "2", issued_at: issued })).toString("base64url");
    expect(parseSignedRequest(`${sig}.${forged}`, SECRET, now)).toBeNull();
    expect(parseSignedRequest(`${sig}.!!!`, SECRET, now)).toBeNull();
  });

  it("簽章錯誤、演算法不對或格式不正確時拒絕", () => {
    expect(parseSignedRequest(sign({ algorithm: "HMAC-SHA256", user_id: "1", issued_at: issued }, "other"), SECRET, now)).toBeNull();
    expect(parseSignedRequest(sign({ algorithm: "none", user_id: "1", issued_at: issued }), SECRET, now)).toBeNull();
    expect(parseSignedRequest(sign({ user_id: "1", issued_at: issued }), SECRET, now)).toBeNull();
    expect(parseSignedRequest(sign({ algorithm: "HMAC-SHA256", user_id: "abc' or 1=1", issued_at: issued }), SECRET, now)).toBeNull();
    expect(parseSignedRequest("not-a-signed-request", SECRET, now)).toBeNull();
    expect(parseSignedRequest(sign({ algorithm: "HMAC-SHA256", user_id: "1", issued_at: issued }), "", now)).toBeNull();
  });
});
