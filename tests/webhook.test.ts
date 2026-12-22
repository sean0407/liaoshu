import { describe, expect, it } from "vitest";
import { dedupeKey, parseWebhook, signPayload, verifySignature } from "@/lib/meta/webhook";
import { renderMessage, toPlainText } from "@/lib/meta/render";

describe("簽章驗證", () => {
  const body = JSON.stringify({ object: "instagram", entry: [], note: "中文 äöå" });
  it("正確的簽章通過，其餘一律拒絕", () => {
    const header = signPayload(body, "secret");
    expect(verifySignature(body, header, "secret")).toBe(true);
    expect(verifySignature(body + " ", header, "secret")).toBe(false);
    expect(verifySignature(body, header, "other")).toBe(false);
    expect(verifySignature(body, null, "secret")).toBe(false);
    expect(verifySignature(body, "sha1=abc", "secret")).toBe(false);
    expect(verifySignature(body, "sha256=zz", "secret")).toBe(false);
    expect(verifySignature(body, header, "")).toBe(false);
  });
});

describe("Webhook 解析", () => {
  it("Instagram 留言（Facebook Login 外型：changes[]、comment_id）", () => {
    const events = parseWebhook({
      object: "instagram",
      entry: [
        {
          id: "178400",
          time: 1765000000,
          changes: [
            {
              field: "comments",
              value: { from: { id: "999", username: "amy" }, comment_id: "c1", text: "+1", media: { id: "m1", media_product_type: "REELS" } },
            },
          ],
        },
      ],
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "comment",
      platform: "instagram",
      channelExternalId: "178400",
      commentId: "c1",
      postId: "m1",
      text: "+1",
      fromId: "999",
      fromUsername: "amy",
      isLive: false,
      timestamp: 1765000000000,
    });
    expect(dedupeKey(events[0])).toBe("instagram:c:c1");
  });

  it("Instagram 留言（Instagram Login 外型：欄位直接在 entry 上、id）與直播留言", () => {
    const events = parseWebhook({
      object: "instagram",
      entry: [
        { id: "178400", time: 1765000000, field: "comments", value: { id: "c2", from: { id: "999", username: "amy" }, text: "我要", media: { id: "m1" } } },
        { id: "178400", time: 1765000000, changes: [{ field: "live_comments", value: { comment_id: "c3", from: { id: "998" }, text: "hi", media: { id: "m9" } } }] },
      ],
    });
    expect(events.map((e) => (e.kind === "comment" ? [e.commentId, e.isLive] : null))).toEqual([
      ["c2", false],
      ["c3", true],
    ]);
  });

  it("帳號自己的留言不處理（避免回覆自己的公開回覆）", () => {
    const events = parseWebhook({
      object: "instagram",
      entry: [{ id: "178400", time: 1, changes: [{ field: "comments", value: { id: "c9", from: { id: "178400" }, text: "已私訊你囉", media: { id: "m1" } } }] }],
    });
    expect(events).toHaveLength(0);
  });

  it("Facebook 粉專留言：只收新增的留言，並分辨第一層與回覆", () => {
    const value = { item: "comment", verb: "add", comment_id: "p1_c1", post_id: "p1", parent_id: "p1", from: { id: "u1", name: "王小明" }, message: "+1" };
    const events = parseWebhook({
      object: "page",
      entry: [
        {
          id: "page1",
          time: 1765000000,
          changes: [
            { field: "feed", value },
            { field: "feed", value: { ...value, comment_id: "p1_c2", parent_id: "p1_c1" } },
            { field: "feed", value: { ...value, verb: "edited" } },
            { field: "feed", value: { item: "reaction", verb: "add", post_id: "p1", from: { id: "u1" } } },
            { field: "feed", value: { ...value, comment_id: "p1_c3", from: { id: "page1", name: "粉專" } } },
          ],
        },
      ],
    });
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ platform: "facebook", commentId: "p1_c1", parentCommentId: null, fromName: "王小明", postId: "p1" });
    expect(events[1]).toMatchObject({ commentId: "p1_c2", parentCommentId: "p1_c1" });
  });

  it("私訊、快速回覆、按鈕回傳；回音與已刪除訊息略過", () => {
    const events = parseWebhook({
      object: "instagram",
      entry: [
        {
          id: "178400",
          time: 1765000000000,
          messaging: [
            { sender: { id: "999" }, recipient: { id: "178400" }, timestamp: 1, message: { mid: "m1", text: "哈囉" } },
            { sender: { id: "999" }, recipient: { id: "178400" }, timestamp: 2, message: { mid: "m2", text: "我已追蹤", quick_reply: { payload: "f:x" } } },
            { sender: { id: "999" }, recipient: { id: "178400" }, timestamp: 3, postback: { mid: "m3", title: "領取", payload: "f:y" } },
            { sender: { id: "178400" }, recipient: { id: "999" }, timestamp: 4, message: { mid: "m4", text: "自動回覆", is_echo: true } },
            { sender: { id: "999" }, recipient: { id: "178400" }, timestamp: 5, message: { mid: "m5", is_deleted: true } },
            { sender: { id: "999" }, recipient: { id: "178400" }, timestamp: 6, message: { mid: "m6", attachments: [{ type: "image" }] } },
          ],
        },
      ],
    });
    expect(events.map((e) => e.kind)).toEqual(["message", "message", "postback", "message"]);
    expect(events[1]).toMatchObject({ quickReplyPayload: "f:x", text: "我已追蹤" });
    expect(events[2]).toMatchObject({ payload: "f:y", title: "領取" });
    expect(events[3]).toMatchObject({ text: "", hasAttachments: true });
  });

  it("看不懂的內容回傳空陣列，不丟錯", () => {
    expect(parseWebhook(null)).toEqual([]);
    expect(parseWebhook({ object: "whatsapp", entry: [{}] })).toEqual([]);
    expect(parseWebhook({ object: "page", entry: [{ id: "p", changes: "x", messaging: [null, 1] }] })).toEqual([]);
  });
});

describe("訊息格式轉換", () => {
  const msg = {
    text: "點下面領取",
    buttons: [
      { type: "url" as const, title: "打開連結", url: "https://example.com" },
      { type: "postback" as const, title: "我已追蹤", payload: "f:1" },
    ],
    quickReplies: [],
  };

  it("Facebook 用按鈕範本", () => {
    expect(renderMessage("facebook", msg)).toEqual({
      attachment: {
        type: "template",
        payload: {
          template_type: "button",
          text: "點下面領取",
          buttons: [
            { type: "web_url", url: "https://example.com", title: "打開連結" },
            { type: "postback", title: "我已追蹤", payload: "f:1" },
          ],
        },
      },
    });
  });

  it("Instagram 短文字用一般型範本，長文字改成文字加快速回覆", () => {
    const short = renderMessage("instagram", msg) as { attachment: { payload: { template_type: string } } };
    expect(short.attachment.payload.template_type).toBe("generic");

    const long = renderMessage("instagram", { ...msg, text: "很長的說明".repeat(20) }) as { text: string; quick_replies: { title: string }[] };
    expect(long.text).toContain("打開連結：https://example.com");
    expect(long.quick_replies).toEqual([{ content_type: "text", title: "我已追蹤", payload: "f:1" }]);
  });

  it("Instagram 文字不超過 1000 bytes", () => {
    const out = renderMessage("instagram", { text: "字".repeat(600), buttons: [], quickReplies: [] }) as { text: string };
    expect(Buffer.byteLength(out.text, "utf8")).toBeLessThanOrEqual(1000);
  });

  it("純文字備援列出網址與選項", () => {
    expect(toPlainText(msg)).toBe("點下面領取\n\n打開連結：https://example.com\n\n請回覆：「我已追蹤」");
    expect(renderMessage("instagram", msg, true)).toEqual({ text: toPlainText(msg) });
    // 文字太長時截短的是前面的文字，網址一定完整
    const url = "https://example.com/p/abcdef?from=0123456789abcdef0123456789abcdef";
    const long = { text: "長".repeat(500), buttons: [{ type: "url" as const, title: "打開活動", url }], quickReplies: [] };
    for (const plain of [false, true]) {
      const { text } = renderMessage("instagram", long, plain) as { text: string };
      expect(text.endsWith(url)).toBe(true);
      expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(1000);
    }
    expect((renderMessage("facebook", { ...long, text: "長".repeat(2500) }, true) as { text: string }).text).toMatch(/from=[0-9a-f]{32}$/);
  });
});
