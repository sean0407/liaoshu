import { describe, expect, it } from "vitest";
import { DEFAULT_REPLY, promisesDm } from "@/lib/reply-promise";

describe("公開回覆有沒有說已經私訊", () => {
  it.each([DEFAULT_REPLY.withDm, "已私訊你囉", "已經幫你私訊了！", "私訊給你了，記得看", "請查看私訊", "看一下訊息匣喔", "We just sent you a DM", "Check your inbox!", "請看私訊", "私訊了喔", "連結傳到私訊了", "已經傳到你的訊息匣", "小盒子傳給你了", "等等私訊你連結"])("算：%s", (reply) => {
    expect(promisesDm(reply)).toBe(true);
  });
  it.each([DEFAULT_REPLY.withoutDm, "歡迎私訊我們", "有問題可以私訊小編", "收到，謝謝你", "已經截止囉", "明天公布名單", "歡迎私訊您的聯絡方式", "可以私訊給您的尺寸", "有問題歡迎私訊你喜歡的款式", "私訊你的訂單編號給我們", "如果你已經私訊我們了，請稍等", "已收到你的私訊", "記得檢查訊息", "看看置頂訊息", "你私訊了嗎", "私訊了解更多", "歡迎私訊了解"])("不算：%s", (reply) => {
    expect(promisesDm(reply)).toBe(false);
  });
});
