import type { Metadata } from "next";
import Link from "next/link";
import { BRAND } from "@/lib/brand";

export const metadata: Metadata = { title: "帳號已停用，正在刪除", robots: { index: false } };

export default function AccountClosedPage() {
  return (
    <main className="mx-auto w-full max-w-md px-5 py-16">
      <h1 className="page-title">帳號已停用，正在刪除資料</h1>
      <p className="mt-3">通常幾分鐘內就會刪完，完成後會寄信告訴你。謝謝你用過{BRAND.name}。</p>
      <p className="mt-3">有連結 LINE 官方帳號的話，請到 LINE 官方帳號後台關掉 Webhook，或改成你要用的工具。</p>
      <Link href="/" className="btn mt-6">
        回首頁
      </Link>
    </main>
  );
}
