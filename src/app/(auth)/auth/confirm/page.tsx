import type { Metadata } from "next";
import { ConfirmLink } from "@/components/auth-form";

// 網址裡有一次性的驗證碼：不讓搜尋引擎收錄，也不透過 Referer 帶到其他網站。
export const metadata: Metadata = { title: "確認連結", robots: { index: false }, referrer: "no-referrer" };

export default function ConfirmPage() {
  return <ConfirmLink />;
}
