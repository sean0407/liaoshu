import type { Metadata } from "next";
import { CredentialsForm } from "@/components/auth-form";

export const metadata: Metadata = { title: "登入" };

export default function LoginPage() {
  return (
    <>
      <h1 className="section-title mb-4 text-lg">登入後台</h1>
      <CredentialsForm mode="login" />
    </>
  );
}
