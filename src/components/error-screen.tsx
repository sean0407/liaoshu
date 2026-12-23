"use client";

import Link from "next/link";
import { useEffect } from "react";
import { t } from "@/i18n/app";

/** 出錯時的畫面：說清楚發生什麼、可以做什麼。細節只留在伺服器紀錄，畫面上只給查詢用的代碼。 */
export function ErrorScreen({ error, retry, home }: { error: unknown; retry: () => void; home: { href: string; label: string } }) {
  useEffect(() => console.error(error), [error]);
  const digest = error && typeof error === "object" && "digest" in error ? String(error.digest) : null;
  return (
    <div role="alert" className="panel mx-auto w-full max-w-xl px-6 py-10 text-center">
      <h1 className="page-title">{t.failure.title}</h1>
      <p className="muted mt-2">{t.failure.body}</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <button type="button" className="btn btn-primary" onClick={() => retry()}>
          {t.failure.retry}
        </button>
        <Link href={home.href} className="btn">
          {home.label}
        </Link>
      </div>
      <p className="muted mt-5 text-[0.84rem]">
        {digest ? <>{t.failure.code(digest)}　</> : null}
        <Link href="/help/contact" className="underline underline-offset-2">
          {t.help.contact}
        </Link>
      </p>
    </div>
  );
}
