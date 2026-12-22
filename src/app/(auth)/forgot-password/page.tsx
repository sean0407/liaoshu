import type { Metadata } from "next";
import { ForgotPasswordForm } from "@/components/auth-form";

export const metadata: Metadata = { title: "忘記密碼" };

export default function ForgotPasswordPage() {
  return (
    <>
      <h1 className="section-title mb-4 text-lg">重設密碼</h1>
      <ForgotPasswordForm />
    </>
  );
}
