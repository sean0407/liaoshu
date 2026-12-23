import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { TwoStepForm } from "@/components/auth-form";
import { adminDb } from "@/lib/db/client";
import { sessionCookie } from "@/lib/session-cookie";
import { twoStepState } from "@/lib/two-step";

export const metadata: Metadata = { title: "輸入驗證碼", robots: { index: false } };

/** 登入的第二步。密碼對了才到得了這裡 */
export default async function TwoStepPage() {
  const session = await sessionCookie.read();
  const state = session ? await twoStepState(session, adminDb()) : null;
  if (!state?.pending) redirect(state ? "/app" : "/login");
  return (
    <>
      <h1 className="section-title mb-1 text-lg">輸入驗證碼</h1>
      <p className="muted mb-4 text-[0.9rem]">打開手機的驗證 App，輸入聊熟的 6 位數。手機不在身邊的話，輸入一組備用碼。</p>
      <TwoStepForm />
      <p className="muted mt-4 text-center text-[0.9rem]">
        <Link href="/help/account" className="underline underline-offset-2">
          手機和備用碼都不見了
        </Link>
      </p>
    </>
  );
}
