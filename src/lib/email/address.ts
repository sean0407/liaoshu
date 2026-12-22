import { domainToASCII, domainToUnicode } from "node:url";

/** 網域的一段：最多 63 個字，不能用連字號開頭或結尾 */
const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
/** 最後一段要以字母開頭，IP 位址（含 1.2.3 這種會被轉成 1.2.0.3 的簡寫）都不收 */
const DOMAIN = new RegExp(`^(?:${LABEL}\\.)+(?=[a-z])${LABEL}$`);

/**
 * 檢查信箱，並把網域換成實際寄送用的寫法（中文網域變 xn--、去掉結尾的點），
 * 同一個收件人才不會被當成好幾個信箱。帳號部分不收引號、括號等變形寫法。
 */
export function mailAddress(value: string): string | null {
  const at = value.lastIndexOf("@");
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (at < 1 || /[\s"(),:;<>@[\]\\]|^\.|\.\.|\.$/.test(local)) return null;
  // 先擋掉網域不該有的符號：轉換時會把 / ? # 後面的字截掉，變成另一個有效的信箱。
  if (/[^a-z0-9.\-\u0080-\uffff]/i.test(domain)) return null;
  const ascii = domainToASCII(domain).replace(/\.$/, "");
  if (!DOMAIN.test(ascii)) return null;
  // 還原不回文字的 xn-- 是無效的網域。
  if (domainToUnicode(ascii).split(".").some((label) => label.startsWith("xn--"))) return null;
  const address = `${local}@${ascii}`;
  return address.length <= 254 ? address : null;
}
