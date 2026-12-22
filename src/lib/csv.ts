// CSV 匯出用的工具。

/**
 * 一個 CSV 儲存格。
 * - 去掉開頭的空白與控制字元後，若以 = + - @ 開頭，試算表可能把它當公式執行，所以前面加單引號變成純文字。
 *   （有些試算表會忽略公式前的空白，只看第一個字元不夠。）
 * - 一律用雙引號包起來，內容裡的雙引號寫成兩個。
 */
export function csvCell(value: string): string {
  const head = value.replace(/^[\s\u0000-\u001f\u007f\u00a0\u3000\ufeff]+/, "");
  // 「+886912345678」這種只有加號與數字的電話不是公式，保留原樣。
  // （中間有空白時試算表可能誤判成公式，所以只放行純數字。系統存的電話本來就不含空白。）
  const risky = /^[=+\-@]/.test(head) && !/^\+\d+$/.test(value);
  const safe = risky || /^[\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}
