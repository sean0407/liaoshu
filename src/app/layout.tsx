import type { Metadata } from "next";
import { LXGW_WenKai_TC, Noto_Sans_TC } from "next/font/google";
import { BRAND } from "@/lib/brand";
import "./globals.css";

// 內文用思源黑體；標題用霞鶩文楷，帶一點手寫感，呼應「對話」這個主題。
const body = Noto_Sans_TC({
  variable: "--font-body",
  weight: ["400", "500", "700"],
  preload: false,
  display: "swap",
});

const heading = LXGW_WenKai_TC({
  variable: "--font-heading",
  weight: ["700"],
  preload: false,
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: `${BRAND.name}｜${BRAND.tagline}`, template: `%s｜${BRAND.name}` },
  description: BRAND.description,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-Hant-TW" className={`${body.variable} ${heading.variable} h-full`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
