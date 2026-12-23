import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ResetPasswordForm } from "@/components/auth-form";
import { pickCode, readPick } from "@/content/starters";
import { getSession } from "@/lib/auth";

export const metadata: Metadata = { title: "設定新密碼", robots: { index: false } };

/** 只有剛從信件連結登入的人才看得到表單（已經用密碼登入的人也要從「忘記密碼」申請） */
async function ResetPasswordGate({ searchParams }: Pick<PageProps<"/reset-password">, "searchParams">) {
  const user = await getSession();
  if (!user?.canReset) {
    return (
      <div className="space-y-4">
        <p role="alert" className="notice notice-error">
          重設密碼的連結已經失效或用過了，請重新申請一次。
        </p>
        <p className="muted text-center text-[0.9rem]">
          <Link href="/forgot-password" className="font-medium text-jade-deep underline underline-offset-2">
            重新申請重設密碼
          </Link>
        </p>
      </div>
    );
  }
  const pick = readPick((await searchParams).make);
  return (
    <>
      <p className="muted mb-4 text-[0.9rem]">替 {user.email} 設定新密碼。</p>
      <ResetPasswordForm make={pick ? pickCode(pick) : undefined} />
    </>
  );
}

export default function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  return (
    <>
      <h1 className="section-title mb-4 text-lg">設定新密碼</h1>
      <Suspense fallback={<p className="faint">載入中…</p>}>
        <ResetPasswordGate searchParams={searchParams} />
      </Suspense>
    </>
  );
}
