"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { Icon } from "@/components/icons";
import { t } from "@/i18n/app";
import { helpTopicOf, SECTIONS, SETTINGS, sectionOf, tabsOf } from "@/lib/menu";

/** 目前所在頁面要到瀏覽器端才知道（動態路由），先顯示沒有標示的選單再補上 */
function WithPath({ render }: { render: (pathname: string) => React.ReactNode }) {
  return (
    <Suspense fallback={render("")}>
      <Current render={render} />
    </Suspense>
  );
}

/** 停在這一項底下的其他頁時是 true，正好在這一頁才是 page */
const current = (pathname: string, item: { href: string }) => (sectionOf(pathname) !== item ? undefined : pathname === item.href ? "page" : "true");

function Current({ render }: { render: (pathname: string) => React.ReactNode }) {
  return render(usePathname());
}

/** 主選單：手機固定在畫面底部，電腦在左側 */
export function NavLinks() {
  return (
    <WithPath
      render={(pathname) => (
        <nav aria-label="主選單" className="main-nav">
          {SECTIONS.map((item) => (
            <Link key={item.href} href={item.href} aria-current={current(pathname, item)} className="main-nav-item">
              <Icon name={item.icon} />
              <span>{item.label}</span>
            </Link>
          ))}
        </nav>
      )}
    />
  );
}

export function SettingsLink() {
  return (
    <WithPath
      render={(pathname) => (
        <Link href={SETTINGS.href} aria-current={current(pathname, SETTINGS)} className="settings-link">
          <Icon name="settings" className="size-5" />
          {SETTINGS.label}
        </Link>
      )}
    />
  );
}

/** 每一頁最下面的說明與客服。開新分頁，寫到一半的內容才不會不見 */
export function HelpLinks({ titles }: { titles: Record<string, string> }) {
  return (
    <WithPath
      render={(pathname) => {
        const topic = helpTopicOf(pathname);
        return (
          <nav aria-label={t.help.title} className="help-links">
            <span>{t.help.link}</span>
            <a href={`/help/${topic}`} target="_blank" rel="noopener">
              {titles[topic]}
            </a>
            <a href="/help" target="_blank" rel="noopener">
              {t.help.center}
            </a>
            <a href="/help/contact" target="_blank" rel="noopener">
              {t.help.contact}
            </a>
          </nav>
        );
      }}
    />
  );
}

/** 同一項底下的頁面切換 */
export function SectionTabs() {
  return (
    <WithPath
      render={(pathname) => {
        const tabs = tabsOf(pathname);
        if (tabs.length === 0) return null;
        return (
          <nav aria-label={t.nav.tabs(sectionOf(pathname)!.label)} className="tabs">
            {tabs.map((tab) => (
              <Link key={tab.href} href={tab.href} aria-current={tab.href === pathname ? "page" : undefined} className="tab">
                {tab.label}
              </Link>
            ))}
          </nav>
        );
      }}
    />
  );
}
