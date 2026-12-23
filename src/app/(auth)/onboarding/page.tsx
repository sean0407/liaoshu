import type { Metadata } from "next";
import { WorkspaceForm } from "@/components/auth-form";
import { requireUser } from "@/lib/auth";

export const metadata: Metadata = { title: "取個名字" };

export default async function OnboardingPage() {
  await requireUser();
  return (
    <>
      <h1 className="section-title mb-1 text-lg">你的品牌或帳號叫什麼？</h1>
      <p className="muted mb-4 text-[0.9rem]">粉絲會在活動頁和收到的信上看到這個名字。</p>
      <WorkspaceForm />
    </>
  );
}
