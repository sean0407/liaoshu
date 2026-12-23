import Link from "next/link";
import { Suspense } from "react";
import { signOutAction } from "@/app/actions/auth";
import { NavLinks } from "@/components/nav-links";
import { isPlatformAdmin, requireContext } from "@/lib/auth";
import { BRAND } from "@/lib/brand";

async function WorkspaceBadge() {
  const ctx = await requireContext();
  const admin = await isPlatformAdmin(ctx.user.id);
  return (
    <div className="border-line-soft px-5 py-3 text-[0.86rem] md:border-t">
      <p className="truncate font-medium" title={ctx.workspace.name}>
        {ctx.workspace.name}
      </p>
      <p className="faint truncate" title={ctx.user.email}>
        {ctx.plan.name}・{ctx.user.email}
      </p>
      <div className="mt-2 flex items-center gap-3">
        <form action={signOutAction}>
          <button type="submit" className="text-ink-soft underline underline-offset-2 hover:text-ink">
            登出
          </button>
        </form>
        {admin ? (
          <Link href="/admin" className="text-ink-soft underline underline-offset-2 hover:text-ink">
            平台管理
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
    <div className="flex flex-1 flex-col md:flex-row">
      <aside className="border-line bg-surface md:sticky md:top-0 md:flex md:h-screen md:w-56 md:shrink-0 md:flex-col md:border-r border-b md:border-b-0">
        <Link href="/app" className="h-display block px-6 pt-5 pb-4 text-xl">
          {BRAND.name}
        </Link>
        <div className="md:flex-1 md:overflow-y-auto">
          <NavLinks />
        </div>
        <div className="hidden md:block">
          <Suspense fallback={<div className="skeleton m-5 h-12" />}>
            <WorkspaceBadge />
          </Suspense>
        </div>
      </aside>
      <main className="min-w-0 flex-1">
        <div className="mx-auto w-full max-w-5xl has-[[data-wide]]:max-w-[88rem] px-5 py-7 md:px-8 md:py-9">{children}</div>
        <div className="border-line border-t md:hidden">
          <Suspense fallback={null}>
            <WorkspaceBadge />
          </Suspense>
        </div>
      </main>
    </div>
  );
}
