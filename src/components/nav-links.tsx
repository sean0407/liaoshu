"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useRef } from "react";
import { t } from "@/i18n/app";

const ITEMS = [
  { href: "/app", label: "總覽" },
  { href: "/app/pages", label: t.nav.pages },
  { href: "/app/fans", label: t.nav.fans },
  { href: "/app/broadcasts", label: t.nav.broadcasts },
  { href: "/app/inbox", label: t.nav.inbox },
  { href: "/app/campaigns", label: "留言回覆" },
  { href: "/app/flows", label: "私訊流程" },
  { href: "/app/dm", label: "私訊規則與 AI" },
  { href: "/app/contacts", label: t.nav.contacts },
  { href: "/app/channels", label: "社群帳號" },
  { href: "/app/simulator", label: "模擬測試" },
  { href: "/app/settings", label: "方案與設定" },
];

function NavList({ pathname }: { pathname: string }) {
  const nav = useRef<HTMLElement>(null);
  // 手機的選單是橫向捲動的，讓目前這一頁停在中間看得到的位置
  useEffect(() => {
    const active = nav.current?.querySelector<HTMLElement>("[aria-current]");
    if (nav.current && active) nav.current.scrollLeft = active.offsetLeft - nav.current.offsetLeft - (nav.current.clientWidth - active.offsetWidth) / 2;
  }, [pathname]);
  return (
    <nav ref={nav} aria-label="主選單" className="flex gap-1 overflow-x-auto px-3 pb-2 md:flex-col md:overflow-visible md:pb-0">
      {ITEMS.map((item) => {
        const active = item.href === "/app" ? pathname === "/app" : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`shrink-0 rounded-md px-3 py-1.5 text-[0.93rem] whitespace-nowrap ${
              active ? "bg-jade-tint font-medium text-jade-deep" : "text-ink-soft hover:bg-line-soft hover:text-ink"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

function ActiveNav() {
  return <NavList pathname={usePathname()} />;
}

/** 目前所在頁面要到瀏覽器端才知道（動態路由），先顯示沒有標示的選單再補上 */
export function NavLinks() {
  return (
    <Suspense fallback={<NavList pathname="" />}>
      <ActiveNav />
    </Suspense>
  );
}
