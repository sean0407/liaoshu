import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CredentialsForm } from "@/components/auth-form";
import { getSession } from "@/lib/auth";

export const metadata: Metadata = { title: "登入" };

export default async function LoginPage() {
  if (await getSession()) redirect("/app");
  return (
    <>
      <h1 className="section-title mb-4 text-lg">登入後台</h1>
      <CredentialsForm mode="login" />
    </>
  );
}
