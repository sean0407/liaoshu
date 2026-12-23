import type { Metadata } from "next";
import Link from "next/link";
import { t } from "@/i18n/app";
import { BRAND } from "@/lib/brand";

export const metadata: Metadata = { title: t.notFound.title };

export default function NotFound() {
  return (
    <main className="flex flex-1 flex-col justify-center px-6 py-16">
      <div className="mx-auto w-full max-w-md">
        <h1 className="h-display text-[2rem] text-balance">{t.notFound.title}</h1>
        <p className="muted mt-2">{t.notFound.body}</p>
        <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2">
          <Link href="/" className="btn">
            {t.notFound.home(BRAND.name)}
          </Link>
          <Link href="/help" className="muted underline underline-offset-4">
            {t.help.center}
          </Link>
        </div>
      </div>
    </main>
  );
}
