import Link from "next/link";
import type { ReactNode } from "react";
import { SiteShell } from "./shell";

/** 說明與文章共用的單欄版面 */
export function Article({ back, title, lead, note, children, foot }: { back: { href: string; label: string }; title: string; lead: ReactNode; note?: ReactNode; children: ReactNode; foot?: ReactNode }) {
  return (
    <SiteShell>
      <article className="mx-auto w-full max-w-3xl px-5 py-10 md:py-16">
        <Link href={back.href} className="muted text-[0.92rem] underline underline-offset-4 hover:text-ink">
          {back.label}
        </Link>
        <h1 className="h-display mt-3 text-[2rem] text-balance md:text-[2.6rem]">{title}</h1>
        {note}
        <p className="mt-4 max-w-[36em] text-[1.08rem] leading-[1.8]">{lead}</p>
        <div className="legal mt-8 text-[1rem]">{children}</div>
        {foot ? <footer className="border-line-soft mt-12 border-t pt-6">{foot}</footer> : null}
      </article>
    </SiteShell>
  );
}
