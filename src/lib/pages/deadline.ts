import type { PageLocale } from "./types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 截止時間給粉絲看的寫法，固定用台灣時間。自己組字串，伺服器和瀏覽器才會完全一樣。 */
export function deadlineText(iso: string, locale: PageLocale): string {
  const taipei = new Date(Date.parse(iso) + 8 * 3600 * 1000);
  const [month, day] = [taipei.getUTCMonth(), taipei.getUTCDate()];
  const time = taipei.toISOString().slice(11, 16);
  return locale === "en" ? `${day} ${MONTHS[month]}, ${time} (Taiwan time)` : `${month + 1} 月 ${day} 日 ${time}（台灣時間）`;
}
