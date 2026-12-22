import type { Metadata } from "next";
import Link from "next/link";
import { CredentialsForm } from "@/components/auth-form";

export const metadata: Metadata = { title: "免費註冊" };

export default function SignupPage() {
  return (
    <>
      <h1 className="section-title mb-1 text-lg">建立帳號</h1>
      <p className="muted mb-4 text-[0.9rem]">免費版不用綁卡，可以先用模擬帳號把流程走過一遍。</p>
      <CredentialsForm mode="signup" />
      <p className="faint mt-4 text-[0.82rem] leading-relaxed">
        建立帳號即表示你同意
        <Link href="/terms" className="underline underline-offset-2 hover:text-ink">
          服務條款
        </Link>
        與
        <Link href="/privacy" className="underline underline-offset-2 hover:text-ink">
          隱私權政策
        </Link>
        。
      </p>
    </>
  );
}
