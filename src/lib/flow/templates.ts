import type { FlowDefinition } from "./types";

// 內建流程範本：建立流程時可以直接套用，再改成自己的文字與連結。

export type FlowTemplate = {
  id: string;
  name: string;
  description: string;
  definition: FlowDefinition;
};

export const FLOW_TEMPLATES: FlowTemplate[] = [
  {
    id: "link",
    name: "領取連結",
    description: "留言後私訊一則訊息，附上連結按鈕。最常見的導購與領取資料用法。",
    definition: {
      start: "link",
      nodes: [
        {
          id: "link",
          type: "message",
          text: "嗨 {{name}}！謝謝你的留言，連結在這裡：",
          buttons: [{ type: "url", title: "立即查看", url: "https://example.com" }],
          quickReplies: [],
          next: null,
        },
      ],
    },
  },
  {
    id: "follow-gate",
    name: "追蹤後領取",
    description: "先請顧客追蹤帳號，點「我已追蹤」後確認追蹤狀態，再送出連結。",
    definition: {
      start: "ask",
      nodes: [
        {
          id: "ask",
          type: "message",
          text: "嗨 {{name}}！先追蹤我們的帳號，再點下面的按鈕領取。",
          buttons: [{ type: "postback", title: "我已追蹤", next: "check" }],
          quickReplies: [],
          next: null,
        },
        { id: "check", type: "condition", check: { kind: "is_follower" }, yes: "tag", no: "retry" },
        { id: "tag", type: "tag", add: ["已領取"], remove: [], next: "link" },
        {
          id: "link",
          type: "message",
          text: "感謝追蹤！這是你的專屬連結：",
          buttons: [{ type: "url", title: "立即領取", url: "https://example.com" }],
          quickReplies: [],
          next: null,
        },
        {
          id: "retry",
          type: "message",
          text: "還沒看到你的追蹤，追蹤後再點一次按鈕就可以囉。",
          buttons: [{ type: "postback", title: "我已追蹤", next: "check" }],
          quickReplies: [],
          next: null,
        },
      ],
    },
  },
  {
    id: "collect-email",
    name: "收集 Email 名單",
    description: "請顧客留下 Email，存進私訊名單並貼上標籤，再送出資料連結。",
    definition: {
      start: "hello",
      nodes: [
        {
          id: "hello",
          type: "message",
          text: "嗨 {{name}}！留下 Email，我們把完整資料寄給你。",
          buttons: [{ type: "postback", title: "好，我要", next: "ask" }],
          quickReplies: [],
          next: null,
        },
        {
          id: "ask",
          type: "collect",
          field: "email",
          prompt: "請輸入你的 Email：",
          retry: "這個 Email 格式好像不太對，請再輸入一次。",
          saveAs: "",
          next: "tag",
        },
        { id: "tag", type: "tag", add: ["已留 Email"], remove: [], next: "thanks" },
        {
          id: "thanks",
          type: "message",
          text: "收到了，謝謝！你也可以先從這裡下載：",
          buttons: [{ type: "url", title: "下載資料", url: "https://example.com" }],
          quickReplies: [],
          next: null,
        },
      ],
    },
  },
  {
    id: "giveaway",
    name: "抽獎登記",
    description: "留言參加抽獎，私訊確認並收集聯絡電話，貼上「抽獎名單」標籤方便匯出。",
    definition: {
      start: "hello",
      nodes: [
        {
          id: "hello",
          type: "message",
          text: "嗨 {{name}}！感謝參加抽獎，點下面按鈕完成登記。",
          buttons: [{ type: "postback", title: "完成登記", next: "ask" }],
          quickReplies: [],
          next: null,
        },
        {
          id: "ask",
          type: "collect",
          field: "phone",
          prompt: "請留下手機號碼，中獎時我們會用它聯絡你：",
          retry: "手機號碼格式不太對，請輸入像 0912345678 這樣的號碼。",
          saveAs: "",
          next: "tag",
        },
        { id: "tag", type: "tag", add: ["抽獎名單"], remove: [], next: "done" },
        {
          id: "done",
          type: "message",
          text: "登記完成！開獎結果會公布在貼文，祝你中獎。",
          buttons: [],
          quickReplies: [],
          next: null,
        },
      ],
    },
  },
  {
    id: "faq-menu",
    name: "常見問題選單",
    description: "顧客私訊關鍵字後，用快速回覆列出常見問題，答不了的轉真人客服。",
    definition: {
      start: "menu",
      nodes: [
        {
          id: "menu",
          type: "message",
          text: "嗨 {{name}}！想了解什麼呢？",
          buttons: [],
          quickReplies: [
            { title: "營業時間", next: "hours" },
            { title: "運費與出貨", next: "shipping" },
            { title: "找真人客服", next: "human" },
          ],
          next: null,
        },
        {
          id: "hours",
          type: "message",
          text: "我們的營業時間是週一到週五 10:00–18:00。",
          buttons: [],
          quickReplies: [{ title: "回到選單", next: "menu" }],
          next: null,
        },
        {
          id: "shipping",
          type: "message",
          text: "滿千免運，下單後 2–3 個工作天出貨。",
          buttons: [],
          quickReplies: [{ title: "回到選單", next: "menu" }],
          next: null,
        },
        { id: "human", type: "handoff", text: "好的，已通知真人客服，請稍候。" },
      ],
    },
  },
];
