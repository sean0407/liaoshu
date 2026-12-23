import { LEGAL } from "@/lib/brand";

// 營運者與聯絡方式；還沒填時顯示「待填」。

export const operatorName = LEGAL.operator ?? "（營運者名稱待填）";
export const contactEmail = LEGAL.contactEmail ?? "（聯絡 Email 待填）";

export function ContactEmail() {
  return LEGAL.contactEmail ? <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a> : <>{contactEmail}</>;
}

export const LEGAL_LINKS = [
  { href: "/privacy", label: "隱私權政策" },
  { href: "/terms", label: "服務條款" },
  { href: "/data-deletion", label: "資料刪除" },
] as const;
