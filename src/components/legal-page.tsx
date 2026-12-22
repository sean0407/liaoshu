import Link from "next/link";
import type { ReactNode } from "react";
import { BRAND, LEGAL, LEGAL_READY } from "@/lib/brand";

// 隱私權政策、服務條款、資料刪除說明共用的外框。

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

export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <header className="border-line-soft border-b">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-3 px-5 py-3">
          <Link href="/" className="h-display text-xl">
            {BRAND.name}
          </Link>
          <Link href="/login" className="btn btn-ghost btn-sm">
            登入
          </Link>
        </div>
      </header>

      <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-5 py-10 md:py-14">
        {LEGAL_READY ? null : (
          <p className="notice notice-warn mb-6">
            草稿：營運者名稱、聯絡 Email、資料存放地區或寄信服務商還沒填，正式上線前請在 <code>src/lib/brand.ts</code>{" "}
            補上，並請法律專業人士審閱內容。
          </p>
        )}
        <h1 className="page-title">{title}</h1>
        <p className="faint mt-1 text-[0.88rem]">生效日：{LEGAL.effectiveDate}</p>
        <div className="legal mt-6">{children}</div>
      </main>

      <footer className="border-line border-t">
        <nav
          aria-label="頁尾導覽"
          className="mx-auto flex w-full max-w-3xl flex-wrap gap-x-5 gap-y-2 px-5 py-6 text-[0.88rem]"
        >
          <Link href="/" className="muted underline-offset-4 hover:text-ink hover:underline">
            {BRAND.name}首頁
          </Link>
          {LEGAL_LINKS.map((link) => (
            <Link key={link.href} href={link.href} className="muted underline-offset-4 hover:text-ink hover:underline">
              {link.label}
            </Link>
          ))}
        </nav>
      </footer>
    </>
  );
}
