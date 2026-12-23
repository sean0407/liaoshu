import Link from "next/link";
import { Suspense } from "react";
import { signOutAction } from "@/app/actions/auth";
import { HelpLinks, NavLinks, SectionTabs, SettingsLink } from "@/components/nav-links";
import { isPlatformAdmin, requireContext } from "@/lib/auth";
import { HELP } from "@/content/help";
import { t } from "@/i18n/app";
import { BRAND } from "@/lib/brand";
import { NO_INDEX } from "@/lib/site";

export const metadata = { robots: NO_INDEX };

const HELP_TITLES = Object.fromEntries(HELP.map(({ slug, title }) => [slug, title]));

async function WorkspaceBadge() {
  const ctx = await requireContext();
  const admin = await isPlatformAdmin(ctx.user.id);
  return (
    <div className="border-line-soft border-t px-5 py-3 text-[0.86rem]">
      <p className="truncate font-medium" title={ctx.workspace.name}>
        {ctx.workspace.name}
      </p>
      <p className="faint truncate" title={ctx.user.email}>
        {ctx.plan.name}・{ctx.user.email}
      </p>
      <div className="mt-2 flex items-center gap-3">
        <form action={signOutAction}>
          <button type="submit" className="text-ink-soft underline underline-offset-2 hover:text-ink">
            {t.nav.signOut}
          </button>
        </form>
        {admin ? (
          <Link href="/admin" className="text-ink-soft underline underline-offset-2 hover:text-ink">
            {t.nav.admin}
          </Link>
        ) : null}
      </div>
    </div>
  );
}

export default async function AppLayout({ children }: LayoutProps<"/app">) {
  // 在開始傳送畫面之前就把沒登入的人導走。換頁時外框不會重跑，所以每一頁自己也要呼叫 requireContext()。
  await requireContext();
  return (
    <div className="app-shell flex flex-1 flex-col md:flex-row">
      <aside className="border-line bg-surface border-b md:sticky md:top-0 md:flex md:h-screen md:w-56 md:shrink-0 md:flex-col md:border-r md:border-b-0">
        <div className="flex items-center justify-between gap-3 py-2 pr-3 pl-5 md:pt-4 md:pb-3">
          <Link href="/app" className="h-display flex min-h-11 items-center text-xl">
            {BRAND.name}
          </Link>
          <SettingsLink />
        </div>
        <NavLinks />
        <div className="mt-auto hidden md:block">
          <Suspense fallback={<div className="skeleton m-5 h-12" />}>
            <WorkspaceBadge />
          </Suspense>
        </div>
      </aside>
      <main className="min-w-0 flex-1">
        <div className="mx-auto w-full max-w-5xl has-[[data-wide]]:max-w-[88rem] px-5 pt-5 pb-10 md:px-8 md:pt-8">
          <SectionTabs />
          {children}
          <HelpLinks titles={HELP_TITLES} />
        </div>
      </main>
    </div>
  );
}
