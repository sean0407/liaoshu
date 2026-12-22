import { site } from "@/i18n/site";

// 常見問題：平台規則照實寫，問題與答案都直接攤開，不收合。

const FAQ: { q: string; a: string }[] = [
  site.faq.noAccount,
  site.faq.fanData,
  {
    q: site.faq.accounts,
    a: "Instagram 需要專業帳號（商業或創作者），不用綁定粉專。Facebook 支援的是粉絲專頁。LINE 需要自己的官方帳號，免費方案就可以。",
  },
  {
    q: "現在就能連結我的 Instagram 或粉專嗎？",
    a: "還不行。真實帳號的連結，要等本平台通過 Meta 審查後才會開通。現在註冊可以先用模擬帳號把留言回覆與私訊流程設定好，開通後直接沿用，不必重做。",
  },
  {
    q: "還沒連結帳號，要怎麼知道設定對不對？",
    a: "用模擬測試。建立一個模擬帳號，自己扮演顧客留言，就能看到實際會送出的公開回覆與私訊。",
  },
  {
    q: "顧客留言後，可以連續傳好幾則私訊嗎？",
    a: "不行，這是 Meta 平台的規則：留言觸發的第一則私訊只能送一則。顧客回應之後（例如點按鈕或回覆訊息），24 小時內才能繼續對話。所以流程的第一則訊息通常會放一個按鈕。",
  },
  {
    q: "可以主動群發訊息給所有粉絲嗎？",
    a: "不行。依平台規則，不能主動群發訊息給沒有跟你互動的人。私訊都是從顧客的留言或來訊開始的。",
  },
  {
    q: "同一個人一直留言，會一直被回覆嗎？",
    a: "不會。同一個人在同一篇貼文只會觸發一次。",
  },
  {
    q: "是怎麼跟 Instagram、Facebook 串接的？",
    a: "使用 Meta 官方 API。",
  },
  {
    q: "AI 會怎麼回覆顧客？",
    a: "AI 依你填寫的品牌語氣與知識回答私訊。答不了的問題會轉給真人，你可以在收件匣接手。每月可用的 AI 回覆則數依方案而定。",
  },
];

export function Faq() {
  return (
    <dl className="grid gap-x-14 gap-y-7 md:grid-cols-2">
      {FAQ.map((item) => (
        <div key={item.q}>
          <dt className="section-title">{item.q}</dt>
          <dd className="muted mt-1 max-w-[40em]">{item.a}</dd>
        </div>
      ))}
    </dl>
  );
}
