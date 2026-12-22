export type ActionState = {
  ok?: boolean;
  error?: string;
  message?: string;
  /** 等待驗證的 Email：登入或註冊後需要驗證信箱時帶回表單，用來顯示「重寄驗證信」 */
  pendingEmail?: string;
  /** 送出失敗時把填過的 Email 留在表單裡，不用重打 */
  email?: string;
  /** 錯誤是暫時性的，可以再試一次 */
  retryable?: boolean;
};

export const fail = (error: string): ActionState => ({ ok: false, error });
export const done = (message?: string): ActionState => ({ ok: true, message });

/** 把多行或逗號分隔的文字拆成不重複的清單 */
export function splitList(value: string, max = 50): string[] {
  const items = value
    .split(/[\n,，、]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set(items)].slice(0, max);
}
