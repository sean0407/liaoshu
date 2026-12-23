// 產品首頁的文字。其他對外頁面的內容在 src/content。

export const site = {
  /** 「想辦＿」 */
  kinds: { quiz: "一個測驗", draw: "一場抽獎", claim: "一份小禮物" },
  hero: {
    body: "粉絲點開連結就能玩，想領禮物時留下 LINE 或 Email。",
    start: "免費做這個活動",
  },
  faq: [
    { q: "粉絲要下載 App 嗎？", a: "不用，點開連結就能玩。" },
    { q: "抽獎可以指定得獎的人嗎？", a: "不行。由系統隨機抽，結果頁任何人都看得到。" },
    { q: "Instagram 留言自動回覆能用了嗎？", a: "還在等 Meta 審查，尚未開通。現在可以先用[模擬帳號](/help/auto-reply)設定好。" },
  ],
} as const;
