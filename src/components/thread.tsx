import { t } from "@/i18n/app";
import { sourceLabel, type ThreadButton, type ThreadMessage, type ThreadQuickReply } from "@/lib/thread";

// 對話泡泡：模擬器、收件匣與活動預覽共用。
// 傳入 onButton／onQuickReply 時按鈕可以點（模擬器用）；沒傳就只是顯示。

const TIME = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

type Props = {
  message: ThreadMessage;
  onButton?: (button: ThreadButton) => void;
  onQuickReply?: (reply: ThreadQuickReply) => void;
  disabled?: boolean;
  showTime?: boolean;
};

function Meta({ message, align }: { message: ThreadMessage; align: "left" | "right" }) {
  const parts: string[] = [];
  if (message.kind === "comment") parts.push(message.permalink ? t.threads.replied : message.postId ? `在貼文 ${message.postId} 留言` : "留言");
  if (message.kind === "public_reply") parts.push("公開回覆留言");
  if (message.kind === "private_reply") parts.push("留言觸發的私訊");
  const source = message.direction === "out" && message.kind !== "public_reply" && sourceLabel(message);
  if (source) parts.push(source);
  if (message.status === "held" || message.status === "queued" || message.status === "sending") parts.push("傳送中");
  if (parts.length === 0) return null;
  return <p className={`faint mb-0.5 text-[0.76rem] ${align === "right" ? "text-right" : ""}`}>{parts.join("・")}</p>;
}

export function MessageBubble({ message, onButton, onQuickReply, disabled, showTime }: Props) {
  const out = message.direction === "out";
  const isComment = message.kind === "comment" || message.kind === "public_reply";
  const bubbleClass = isComment ? "bubble-comment" : out ? "bubble-out" : "bubble-in";
  const body = message.kind === "postback" ? `點了「${message.body}」` : message.body || "（沒有文字內容）";

  return (
    <div className={`thread-in flex flex-col ${out ? "items-end" : "items-start"}`}>
      <Meta message={message} align={out ? "right" : "left"} />
      <div className={`bubble ${bubbleClass}`}>{body}</div>

      {message.buttons.length > 0 ? (
        <div className="mt-1.5 w-[min(85%,16rem)] space-y-1.5">
          {message.buttons.map((button, index) =>
            button.type === "url" ? (
              <a
                key={index}
                href={button.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="bubble-button"
                title={button.url}
              >
                {button.title}
              </a>
            ) : onButton ? (
              <button key={index} type="button" className="bubble-button" disabled={disabled} onClick={() => onButton(button)}>
                {button.title}
              </button>
            ) : (
              <span key={index} className="bubble-button">
                {button.title}
              </span>
            ),
          )}
        </div>
      ) : null}

      {message.quickReplies.length > 0 ? (
        <div className="mt-1.5 flex max-w-[85%] flex-wrap justify-end gap-1.5">
          {message.quickReplies.map((reply, index) =>
            onQuickReply ? (
              <button key={index} type="button" className="bubble-chip" disabled={disabled} onClick={() => onQuickReply(reply)}>
                {reply.title}
              </button>
            ) : (
              <span key={index} className="bubble-chip">
                {reply.title}
              </span>
            ),
          )}
        </div>
      ) : null}

      {message.status === "failed" ? (
        <p role="alert" className="mt-1 max-w-[85%] text-[0.8rem] text-alert [overflow-wrap:anywhere]">
          沒有送達：{message.error ?? "未知原因"}
        </p>
      ) : message.error ? (
        <p className="faint mt-1 max-w-[85%] text-[0.8rem] [overflow-wrap:anywhere]">{message.error}</p>
      ) : null}
      {showTime ? (
        <p className="faint mt-0.5 text-[0.74rem]">
          {TIME.format(new Date(message.createdAt))}
          {message.permalink ? (
            <a href={message.permalink} target="_blank" rel="noopener noreferrer" className="ml-2 underline underline-offset-2">
              {t.threads.open}
            </a>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

export function Thread({ messages, ...rest }: { messages: ThreadMessage[] } & Omit<Props, "message">) {
  return (
    <div className="space-y-3">
      {messages.map((message) => (
        <MessageBubble key={message.id} message={message} {...rest} />
      ))}
    </div>
  );
}
