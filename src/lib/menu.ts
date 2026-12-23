import type { IconName } from "@/components/icons";
import { t } from "@/i18n/app";

type Tab = { href: string; label: string };
export type Section = { href: string; label: string; icon: IconName; tabs: Tab[] };

/** 後台選單：主選單 5 項。同一項底下的頁面用分頁切換，網址維持原樣，舊書籤照樣能開。 */
export const SECTIONS: Section[] = [
  { href: "/app", label: t.nav.home, icon: "home", tabs: [] },
  { href: "/app/pages", label: t.nav.pages, icon: "event", tabs: [] },
  { href: "/app/inbox", label: t.nav.inbox, icon: "inbox", tabs: [] },
  {
    href: "/app/fans",
    label: t.nav.fanSection,
    icon: "fans",
    tabs: [
      { href: "/app/fans", label: t.nav.fans },
      { href: "/app/contacts", label: t.nav.contacts },
      { href: "/app/broadcasts", label: t.nav.broadcasts },
    ],
  },
  {
    href: "/app/campaigns",
    label: t.nav.auto,
    icon: "auto",
    tabs: [
      { href: "/app/campaigns", label: t.nav.campaigns },
      { href: "/app/dm", label: t.nav.dm },
      { href: "/app/flows", label: t.nav.flows },
      { href: "/app/simulator", label: t.nav.simulator },
    ],
  },
];

export const SETTINGS: Section = {
  href: "/app/channels",
  label: t.nav.settings,
  icon: "settings",
  tabs: [
    { href: "/app/channels", label: t.nav.channels },
    { href: "/app/settings", label: t.nav.general },
    { href: "/app/settings/plan", label: t.nav.plan },
  ],
};

const under = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

/** 這個網址屬於哪一項；子頁面（例如編輯某個活動）也算在內 */
export function sectionOf(pathname: string): Section | null {
  if (pathname === "/app") return SECTIONS[0];
  return [...SECTIONS.slice(1), SETTINGS].find((s) => under(pathname, s.href) || s.tabs.some((tab) => under(pathname, tab.href))) ?? null;
}

/** 每一頁對應的說明（src/content/help.ts 的 slug）；先寫的先比 */
const HELP_TOPICS: [prefix: string, slug: string][] = [
  ["/app/channels", "line"],
  ["/app/settings/plan", "plan"],
  ["/app/settings", "account"],
  ["/app/fans", "fans"],
  ["/app/contacts", "fans"],
  ["/app/broadcasts", "broadcasts"],
  ["/app/dm", "ai"],
  ["/app/campaigns", "auto-reply"],
  ["/app/flows", "auto-reply"],
  ["/app/simulator", "auto-reply"],
  ["/app/inbox", "inbox"],
];

export const helpTopicOf = (pathname: string): string => HELP_TOPICS.find(([prefix]) => under(pathname, prefix))?.[1] ?? "start";

/** 分頁只出現在清單這一層；進到單一項目後，用頁面上的返回連結 */
export function tabsOf(pathname: string): Tab[] {
  const tabs = sectionOf(pathname)?.tabs ?? [];
  return tabs.some((tab) => tab.href === pathname) ? tabs : [];
}
