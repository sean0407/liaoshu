import type { Metadata } from "next";
import { WorkspaceForm } from "@/components/auth-form";

export const metadata: Metadata = { title: "建立工作區" };

export default function OnboardingPage() {
  return (
    <>
      <h1 className="section-title mb-1 text-lg">幫你的工作區取個名字</h1>
      <p className="muted mb-4 text-[0.9rem]">工作區用來放你的社群帳號、活動與顧客名單。</p>
      <WorkspaceForm />
    </>
  );
}
