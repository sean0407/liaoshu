import { FLOW_TEMPLATES } from "@/lib/flow/templates";
import { DemoThread, type DemoStep } from "./demo-thread";

// 「留言自動回覆的兩種用法」：左邊說明、右邊一小段對話串。
// 私訊文字取自內建流程範本（src/lib/flow/templates.ts），讓示意與實際套用範本後看到的一致。

type UseCase = {
  title: string;
  body: string;
  /** 對應的內建流程範本 id */
  templateId: string;
  caption: string;
  steps: DemoStep[];
};

const USE_CASES: UseCase[] = [
  {
    title: "團購留言 +1",
    body: "貼文寫「留言 +1 私訊下單連結」。粉絲留言後，公開回覆請他看私訊，下單連結用私訊送到。公開回覆準備幾種說法，每次隨機挑一則，留言區看起來不會整排一樣。",
    templateId: "link",
    caption: "示意：兩位粉絲留言，各自收到公開回覆與私訊。",
    steps: [
      {
        type: "comment",
        who: "小安",
        body: (
          <>
            <span className="keyword">+1</span> 兩組
          </>
        ),
      },
      { type: "public_reply", body: "已私訊你囉" },
      {
        type: "comment",
        who: "阿哲",
        body: (
          <>
            我也 <span className="keyword">+1</span>
          </>
        ),
      },
      { type: "public_reply", body: "收到，請看私訊" },
      { type: "divider", label: "阿哲收到的私訊" },
      { type: "dm_out", body: "嗨 阿哲！謝謝你的留言，連結在這裡：", buttons: ["立即查看"] },
    ],
  },
  {
    title: "追蹤後領取",
    body: "想把資料或優惠留給追蹤者時用。私訊先請粉絲追蹤帳號，點「我已追蹤」後確認追蹤狀態，有追蹤才送出連結；還沒追蹤，就請他追蹤後再點一次。",
    templateId: "follow-gate",
    caption: "示意：確認追蹤後才送出連結。",
    steps: [
      {
        type: "comment",
        who: "小美",
        body: (
          <>
            <span className="keyword">想要</span>
          </>
        ),
      },
      { type: "divider", label: "小美收到的私訊" },
      { type: "dm_out", body: "嗨 小美！先追蹤我們的帳號，再點下面的按鈕領取。", buttons: ["我已追蹤"] },
      { type: "dm_in", body: "點了「我已追蹤」" },
      { type: "dm_out", body: "感謝追蹤！這是你的專屬連結：", buttons: ["立即領取"] },
    ],
  },
];

export function UseCases() {
  return (
    <div className="border-line border-t">
      {USE_CASES.map((useCase) => {
        const template = FLOW_TEMPLATES.find((t) => t.id === useCase.templateId);
        return (
          <article key={useCase.title} className="border-line-soft grid gap-x-12 gap-y-5 border-b py-8 md:grid-cols-[1fr_22rem] md:py-10">
            <div className="md:sticky md:top-8 md:self-start">
              <h3 className="h-display text-[1.3rem]">{useCase.title}</h3>
              <p className="muted mt-2 max-w-[40em]">{useCase.body}</p>
              {template ? <p className="faint mt-3 text-[0.86rem]">建立流程時可以直接套用內建範本「{template.name}」。</p> : null}
            </div>
            <DemoThread steps={useCase.steps} caption={useCase.caption} />
          </article>
        );
      })}
    </div>
  );
}
