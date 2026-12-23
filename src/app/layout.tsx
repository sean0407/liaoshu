import { LXGW_WenKai_TC, Noto_Sans_TC } from "next/font/google";
import { siteMetadata } from "@/lib/site";
import "./globals.css";

// 內文用思源黑體；標題用霞鶩文楷，帶一點手寫感，呼應「對話」這個主題。
const body = Noto_Sans_TC({
  variable: "--font-body",
  weight: ["400", "500", "700"],
  preload: false,
  // 和手機內建的中文字型很像：第一次來不及載入就先用內建的，不要讀到一半整頁文字重新換行
  display: "optional",
});

const heading = LXGW_WenKai_TC({
  variable: "--font-heading",
  weight: ["700"],
  preload: false,
  display: "swap",
});

export const metadata = siteMetadata();

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-Hant-TW" className={`${body.variable} ${heading.variable} h-full`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
