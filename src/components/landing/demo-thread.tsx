import type { ReactNode } from "react";

// 首頁用的對話串示意：只是畫面，不能操作。
// 泡泡的樣式與左右位置跟後台的 MessageBubble 一致（顧客在左、商家在右）。

export type DemoStep =
  | { type: "comment"; who: string; body: ReactNode }
  | { type: "public_reply"; body: ReactNode }
  | { type: "divider"; label: string }
  | { type: "dm_out"; meta?: string; body: ReactNode; buttons?: string[] }
  | { type: "dm_in"; body: ReactNode }
  | { type: "note"; body: ReactNode };

type Props = {
  steps: DemoStep[];
  /** 給螢幕報讀軟體的說明，同時顯示在對話串下方 */
  caption: string;
  /** 載入時一則一則依序出現（全頁只有首屏用） */
  animate?: boolean;
  className?: string;
};

const META = "faint mb-0.5 text-[0.76rem]";

function Step({ step }: { step: DemoStep }) {
  switch (step.type) {
    case "comment":
      return (
        <div className="flex flex-col items-start">
          <p className={META}>{step.who}在貼文留言</p>
          <div className="bubble bubble-comment">{step.body}</div>
        </div>
      );
    case "public_reply":
      return (
        <div className="flex flex-col items-end">
          <p className={META}>公開回覆留言</p>
          <div className="bubble bubble-comment">{step.body}</div>
        </div>
      );
    case "divider":
      return (
        <div className="flex items-center gap-3 py-1">
          <span className="bg-line-soft h-px flex-1" />
          <span className="faint text-[0.76rem]">{step.label}</span>
          <span className="bg-line-soft h-px flex-1" />
        </div>
      );
    case "dm_out":
      return (
        <div className="flex flex-col items-end">
          {step.meta ? <p className={META}>{step.meta}</p> : null}
          <div className="bubble bubble-out">{step.body}</div>
          {step.buttons?.length ? (
            <div className="mt-1.5 w-[min(85%,16rem)] space-y-1.5">
              {step.buttons.map((title) => (
                <span key={title} className="bubble-button">
                  {title}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      );
    case "dm_in":
      return (
        <div className="flex flex-col items-start">
          <div className="bubble bubble-in">{step.body}</div>
        </div>
      );
    case "note":
      return <p className="muted flex flex-wrap items-center justify-center gap-1.5 text-center text-[0.8rem]">{step.body}</p>;
  }
}

export function DemoThread({ steps, caption, animate = false, className = "" }: Props) {
  return (
    <figure className={className}>
      <div className="panel space-y-3 p-4 sm:p-5">
        {steps.map((step, index) => (
          <div
            key={index}
            className={animate ? "thread-in" : undefined}
            style={animate ? { animationDelay: `${0.3 + index * 0.55}s` } : undefined}
          >
            <Step step={step} />
          </div>
        ))}
      </div>
      <figcaption className="faint mt-2 text-[0.8rem]">{caption}</figcaption>
    </figure>
  );
}
