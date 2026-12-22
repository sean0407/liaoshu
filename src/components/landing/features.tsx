import type { ReactNode } from "react";
import { site } from "@/i18n/site";

// 「可以做什麼」：左邊功能名稱、右邊說明，一列一項。

const FEATURES: { title: string; body: ReactNode }[] = [
  site.features.pages,
  site.features.fans,
  {
    title: "留言自動回覆",
    body: "Instagram 貼文、Reels 與 Facebook 粉專貼文底下的留言，都能自動公開回覆。可以只指定幾篇貼文，也可以套用到全部貼文。公開回覆可以準備多則，每次隨機挑一則送出。",
  },
  {
    title: "觸發條件",
    body: (
      <>
        關鍵字可以設成「包含任一」「包含全部」「完全相符」，或是任何留言都觸發，像 <span className="keyword">+1</span>、
        <span className="keyword">想要</span> 這樣的口令。還能加上排除關鍵字、要求至少標註幾位朋友。同一個人在同一篇貼文只會觸發一次。
      </>
    ),
  },
  {
    title: "留言後自動私訊",
    body: "顧客留言後，自動送出一則私訊，接著走你設計好的多步驟流程：按鈕、快速回覆、收集 Email 或電話、確認追蹤後才給連結、貼標籤、轉給真人。",
  },
  {
    title: "私訊關鍵字與 AI 回覆",
    body: "顧客直接私訊時，可以用關鍵字規則回覆，也可以交給 AI。AI 依你填寫的品牌語氣與知識回答，答不了的問題會轉給真人。",
  },
  {
    title: "收件匣",
    body: "需要真人處理的對話，在收件匣接手回覆。",
  },
  site.features.contacts,
  {
    title: "模擬測試",
    body: "不用連結真實帳號，就能自己扮演顧客留言，看看實際會收到什麼公開回覆與私訊。",
  },
];

export function Features() {
  return (
    <dl className="border-line border-t">
      {FEATURES.map((feature) => (
        <div key={feature.title} className="border-line-soft grid gap-x-10 gap-y-1 border-b py-5 md:grid-cols-[14rem_1fr]">
          <dt className="section-title">{feature.title}</dt>
          <dd className="muted max-w-[40em]">{feature.body}</dd>
        </div>
      ))}
    </dl>
  );
}
