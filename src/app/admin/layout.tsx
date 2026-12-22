import type { Metadata } from "next";
import Link from "next/link";
import { requirePlatformAdmin } from "@/lib/auth";
import { BRAND } from "@/lib/brand";

export const metadata: Metadata = {
  title: "平台管理",
  robots: { index: false, follow: false },
};

// 換頁時外框不會重跑，所以 /admin 底下的每一頁自己也要呼叫 requirePlatformAdmin()。
export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  await requirePlatformAdmin();
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-line border-b bg-surface">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-3 md:px-8">
          <p className="flex items-baseline gap-3">
            <span className="h-display text-xl">{BRAND.name}</span>
            <span className="muted text-[0.93rem]">平台管理</span>
          </p>
          <Link href="/app" className="text-[0.93rem] text-ink-soft underline underline-offset-2 hover:text-ink">
            回到後台
          </Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-5 py-7 md:px-8 md:py-9">{children}</main>
    </div>
  );
}
