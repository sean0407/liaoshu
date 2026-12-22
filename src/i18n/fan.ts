import type { PageLocale } from "@/lib/pages/types";

// 粉絲看得到的文字：活動頁、領取頁與驗證信。新增語言時在這裡加一組，並更新 PAGE_LOCALES。

/** 中文句子裡夾英文名稱時，前後才留空格；中文名稱直接接上 */
const name = (value: string) => `${/^[!-~]/.test(value) ? " " : ""}${value}${/[!-~]$/.test(value) ? " " : ""}`;

const zhTW = {
  hostedBy: (organizer: string) => `${name(organizer)}的活動`.trimStart(),
  change: "改答案",
  askEmail: (gift: string) => `「${gift}」要寄到哪個信箱？`,
  emailLabel: "Email",
  emailPlaceholder: "you@example.com",
  consent: (organizer: string) => `我同意${name(organizer)}用這個 Email 寄送活動內容與後續消息。`,
  consentMore: "個人資料怎麼使用",
  consentDetail: (organizer: string, brand: string) =>
    `由${name(organizer)}收集你的 Email 與活動答案，用來寄送這次的內容、了解你的興趣，以及寄送後續消息，直到你要求停止為止。資料由${name(brand)}代為保管，不會賣給別人。你可以隨時向${name(organizer)}要求查看、更正、停止使用或刪除。不提供的話，就沒辦法領取這次的內容。`,
  privacy: "隱私權政策",
  /** 從留言後的私訊打開時顯示 */
  linked: (organizer: string, platform: string, account: string | null) =>
    `你是從 ${platform} 私訊過來的，${name(organizer).trimStart()}會把這次的資料和你的 ${platform} 帳號${account ? `（${account}）` : ""}記在一起。`,
  notMe: "這不是我的帳號",
  /** 留言後送出的私訊 */
  dm: { body: (title: string) => `謝謝你的留言！「${title}」在這裡，點開就能參加：`, button: "打開活動" },
  loading: "載入中…",
  needScript: "這個頁面需要開啟 JavaScript 才能領取。",
  submit: "寄給我",
  sending: "寄送中…",
  sent: (email: string) => `寄到 ${email} 了。打開信、按裡面的按鈕，就能領取。`,
  sentHint: "連結 24 小時內有效。沒看到的話，找找垃圾信件匣。",
  resend: "沒收到，再寄一次",
  otherEmail: "換一個信箱",
  ended: "這個活動已經結束了",
  endedHint: (organizer: string) => `謝謝你來看看，之後的活動請留意${name(organizer)}的消息。`,
  poweredBy: (brand: string) => `用${name(brand)}製作`,
  /** 按下確認前還不知道是哪一封信，商家可能已經換了禮物，所以不寫禮物名稱 */
  confirmTitle: "領取你的禮物",
  confirmHint: (organizer: string) => `按下按鈕，確認這是你的信箱，${name(organizer).trimStart()}的內容就會出現。`,
  confirmButton: "確認並領取",
  confirming: "確認中…",
  openGift: (gift: string) => `打開「${gift}」`,
  until: (deadline: string) => `${deadline}截止`,
  yourResult: "你的結果",
  draw: {
    facts: (prize: string, winners: number) => `獎品是「${prize}」，會抽出 ${winners} 位。`,
    rules: "活動規則",
    askEmail: "用哪個信箱參加？得獎時會寄到這裡。",
    submit: "參加抽獎",
    sent: (email: string) => `寄到 ${email} 了。打開信、按裡面的按鈕，才算登記完成。`,
    confirmTitle: "確認參加抽獎",
    confirmHint: (organizer: string) => `按下按鈕，確認這是你的信箱，就完成${name(organizer)}的抽獎登記。`,
    confirmButton: "確認參加",
    joined: (deadline: string | null) => (deadline ? `登記完成。${deadline}截止後抽獎，得獎的人會收到通知。` : "登記完成。截止後抽獎，得獎的人會收到通知。"),
    alreadyDone: "你已經登記過了，每個人只有一次機會。",
    endedHint: (organizer: string) => `報名已經截止，得獎的人會收到${name(organizer)}的通知。`,
  },
  alreadyDone: "你之前已經領過了，內容還在這裡。",
  previewSent: "預覽到這裡。真正的粉絲會收到一封驗證信，點了之後看到下面的內容：",
  errors: {
    email: "Email 看起來不對，再檢查一次。",
    consent: "要先勾選同意，才能寄給你。",
    stale: "活動內容剛剛更新了，請重新整理頁面再試一次。",
    ended: "這個活動已經結束了。",
    tooMany: "已經寄了好幾次了。先找找信箱與垃圾信件匣，或晚一點再試。",
    busy: "現在參加的人太多，請晚一點再試一次。",
    failed: "剛剛沒有寄成功，請再試一次。",
    link: "這個連結不完整，請回到信件再點一次按鈕。",
    expired: "這個連結已經過期，請回到活動頁重新填一次。",
    closed: "抽獎已經截止，來不及登記了。",
    unavailable: "目前無法確認，請稍後再試一次。",
  },
  mail: {
    from: (organizer: string, brand: string) => `${organizer}（透過${name(brand)}寄送）`,
    subject: (gift: string) => `領取你的「${gift}」`,
    hello: "你好，",
    body: (organizer: string, title: string) => `謝謝你參加${name(organizer)}的「${title}」。按下面的按鈕確認信箱，就能領取。`,
    button: "確認並領取",
    drawSubject: (title: string) => `確認參加「${title}」`,
    drawBody: (organizer: string, title: string, deadline: string | null) =>
      `謝謝你參加${name(organizer)}的「${title}」。按下面的按鈕確認信箱，才算登記完成${deadline ? `，請在 ${deadline}之前確認` : ""}。`,
    drawButton: "確認參加",
    footer: (organizer: string, brand: string) =>
      `連結 24 小時內有效。如果不是你填的，忽略這封信就好，你的 Email 不會被加進名單。這封信由${name(brand)}代替${name(organizer)}寄出。`,
  },
};

export type FanText = typeof zhTW;

const en: FanText = {
  hostedBy: (organizer) => `From ${organizer}`,
  change: "Change answer",
  askEmail: (gift) => `Where should we send “${gift}”?`,
  emailLabel: "Email",
  emailPlaceholder: "you@example.com",
  consent: (organizer) => `I agree that ${organizer} may email me this and future updates.`,
  consentMore: "How your data is used",
  consentDetail: (organizer, brand) =>
    `${organizer} collects your email and answers to send you this content, understand your interests and send future updates, until you ask them to stop. ${brand} stores the data on their behalf and never sells it. You can ask ${organizer} to show, correct, stop using or delete your data at any time. Without your email we can’t send you this content.`,
  privacy: "Privacy policy",
  linked: (organizer, platform, account) =>
    `You came here from a ${platform} message, so ${organizer} will keep this together with your ${platform} account${account ? ` (${account})` : ""}.`,
  notMe: "This isn’t my account",
  dm: { body: (title) => `Thanks for your comment! Here is “${title}”:`, button: "Open" },
  loading: "Loading…",
  needScript: "Please turn on JavaScript to claim this.",
  submit: "Send it to me",
  sending: "Sending…",
  sent: (email) => `Sent to ${email}. Open the email and press the button to get it.`,
  sentHint: "The link works for 24 hours. If you can’t see it, check your spam folder.",
  resend: "Didn’t get it? Send again",
  otherEmail: "Use another email",
  ended: "This event has ended",
  endedHint: (organizer) => `Thanks for stopping by. Watch for news from ${organizer}.`,
  poweredBy: (brand) => `Made with ${brand}`,
  confirmTitle: "Get your gift",
  confirmHint: (organizer) => `Press the button to confirm this is your email and see what ${organizer} has for you.`,
  confirmButton: "Confirm and get it",
  confirming: "Confirming…",
  openGift: (gift) => `Open “${gift}”`,
  until: (deadline) => `Closes ${deadline}`,
  yourResult: "Your result",
  draw: {
    facts: (prize, winners) => `The prize is “${prize}”. ${winners === 1 ? "One winner" : `${winners} winners`} will be drawn.`,
    rules: "Rules",
    askEmail: "Which email should we enter? We’ll write to it if you win.",
    submit: "Enter the draw",
    sent: (email) => `Sent to ${email}. Open the email and press the button to complete your entry.`,
    confirmTitle: "Confirm your entry",
    confirmHint: (organizer) => `Press the button to confirm this is your email and enter the draw from ${organizer}.`,
    confirmButton: "Confirm my entry",
    joined: (deadline) => (deadline ? `You’re in. The draw takes place after ${deadline}, and winners will be contacted.` : "You’re in. Winners will be contacted after the draw."),
    alreadyDone: "You’re already entered. Everyone gets one chance.",
    endedHint: (organizer) => `Entries are closed. ${organizer} will contact the winners.`,
  },
  alreadyDone: "You’ve already claimed this. It’s still here for you.",
  previewSent: "The preview stops here. Real fans get a confirmation email, then see this:",
  errors: {
    email: "That email doesn’t look right. Please check it.",
    consent: "Please tick the box so we can email you.",
    stale: "This page was just updated. Please refresh and try again.",
    ended: "This event has ended.",
    tooMany: "We’ve already sent several emails. Check your inbox and spam folder, or try again later.",
    busy: "Too many people are here right now. Please try again later.",
    failed: "That didn’t send. Please try again.",
    link: "This link is incomplete. Go back to the email and press the button again.",
    expired: "This link has expired. Go back to the event page and fill it in again.",
    closed: "Entries for this draw have closed.",
    unavailable: "We can’t confirm this right now. Please try again shortly.",
  },
  mail: {
    from: (organizer, brand) => `${organizer} via ${brand}`,
    subject: (gift) => `Get your “${gift}”`,
    hello: "Hi,",
    body: (organizer, title) => `Thanks for joining “${title}” from ${organizer}. Press the button to confirm your email and get it.`,
    button: "Confirm and get it",
    drawSubject: (title) => `Confirm your entry for “${title}”`,
    drawBody: (organizer, title, deadline) =>
      `Thanks for joining “${title}” from ${organizer}. Press the button to confirm your email and complete your entry${deadline ? `. Please confirm before ${deadline}` : ""}.`,
    drawButton: "Confirm my entry",
    footer: (organizer, brand) =>
      `The link works for 24 hours. If this wasn’t you, just ignore this email and you won’t be added to any list. Sent by ${brand} on behalf of ${organizer}.`,
  },
};

const FAN_TEXT: Record<PageLocale, FanText> = { "zh-TW": zhTW, en };

export function fanText(locale: PageLocale): FanText {
  return FAN_TEXT[locale];
}

export type FanErrorCode = keyof FanText["errors"];
