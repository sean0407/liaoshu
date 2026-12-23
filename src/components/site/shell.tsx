import Link from "next/link";
import type { ReactNode } from "react";
import { LEGAL_LINKS } from "@/components/legal-page";
import { siteNav } from "@/content/site-pages";
import { BRAND } from "@/lib/brand";

// 對外頁面共用的頁首與頁尾。純靜態：不讀 cookies、不查資料庫。

const FOOT_LINK = "inline-block py-1 underline-offset-4 opacity-90 hover:underline hover:opacity-100";

export function SiteShell({ children }: { children: ReactNode }) {
  return (
    <>
      <a href="#main" className="btn btn-primary sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-3 focus:z-10">
        跳到主要內容
      </a>
      <header className="bg-leaf text-cream on-leaf">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-5 py-3">
          <Link href="/" className="h-display py-1 text-xl">
            {BRAND.name}
          </Link>
          <nav aria-label="主要導覽" className="flex items-center gap-1 sm:gap-2">
            {siteNav.top.map((link) => (
              <Link key={link.href} href={link.href} className="btn btn-ghost btn-sm hidden md:inline-flex">
                {link.label}
              </Link>
            ))}
            <Link href="/login" className="btn btn-ghost btn-sm">
              登入
            </Link>
            <Link href="/signup" className="btn btn-primary btn-sm">
              免費註冊
            </Link>
          </nav>
        </div>
      </header>

      <main id="main" className="flex-1">
        {children}
      </main>

      <footer className="bg-leaf text-cream on-leaf">
        <div className="mx-auto grid w-full max-w-5xl gap-x-10 grid-cols-2 gap-y-8 px-5 py-10 text-[0.92rem] md:grid-cols-[1.6fr_1fr_1fr_1fr]">
          <div className="max-md:col-span-2">
            <p className="h-display text-lg">{BRAND.name}</p>
            <p className="mt-1 max-w-[24em] opacity-90">{BRAND.description}</p>
          </div>
          {[...siteNav.foot, { title: "條款", links: LEGAL_LINKS }].map((group) => (
            <nav key={group.title} aria-label={group.title}>
              <p className="font-medium">{group.title}</p>
              <ul className="mt-1">
                {group.links.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href} className={FOOT_LINK}>
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
      </footer>
    </>
  );
}
