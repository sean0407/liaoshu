// 產品名稱集中在這裡，改名只要改這個檔案。
export const BRAND = {
  name: "聊熟",
  tagline: "把路過的人，聊成熟客",
  description:
    "做一個粉絲想玩的活動，知道誰來過、喜歡什麼，之後還能再聯絡。",
} as const;

// 隱私權政策、服務條款用的營運者資訊。上線前一定要填；沒填時這些頁面會顯示「草稿」提醒。
export const LEGAL = {
  /** 營運者名稱（公司或個人） */
  operator: null as string | null,
  /** 處理隱私與資料刪除請求的聯絡 Email */
  contactEmail: null as string | null,
  /** 資料存放的地區（依實際使用的 Supabase 與 Vercel 區域填寫，例如「新加坡」） */
  dataRegion: null as string | null,
  /** 寄活動驗證信的服務商名稱（SMTP_URL 指到的那一家） */
  mailProvider: null as string | null,
  /** 條款生效日 */
  effectiveDate: "2026 年 12 月 7 日",
};

export const LEGAL_READY = LEGAL.operator !== null && LEGAL.contactEmail !== null && LEGAL.dataRegion !== null && LEGAL.mailProvider !== null;
