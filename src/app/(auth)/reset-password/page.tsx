import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ResetPasswordForm } from "@/components/auth-form";
import { cookies } from "next/headers";
import { getSession } from "@/lib/auth";
import { RESET_COOKIE } from "@/lib/password-reset";

export const metadata: Metadata = { title: "設定新密碼", robots: { index: false } };

/** 只有透過重設密碼信登入後才看得到表單（已經用密碼登入的人也要從「忘記密碼」申請） */
async function ResetPasswordGate() {
  const { user } = await getSession();
  const fromResetLink = user !== null && (await cookies()).get(RESET_COOKIE)?.value === user.id;
  if (!user || !fromResetLink) {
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
  return (
    <>
      <p className="muted mb-4 text-[0.9rem]">替 {user.email} 設定新密碼。</p>
      <ResetPasswordForm />
    </>
  );
}

export default function ResetPasswordPage() {
  return (
    <>
      <h1 className="section-title mb-4 text-lg">設定新密碼</h1>
      <Suspense fallback={<p className="faint">載入中…</p>}>
        <ResetPasswordGate />
      </Suspense>
    </>
  );
}
