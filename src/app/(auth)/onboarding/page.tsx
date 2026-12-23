import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { WorkspaceForm } from "@/components/auth-form";
import { pickCode, readPick } from "@/content/starters";
import { hasWorkspace } from "@/lib/auth";

export const metadata: Metadata = { title: "取個名字" };

export default async function OnboardingPage({ searchParams }: PageProps<"/onboarding">) {
  const pick = readPick((await searchParams).make);
  // 已經有工作區的人不用再取一次名字
  if (await hasWorkspace()) redirect(pick ? `/app/pages/new?make=${pickCode(pick)}` : "/app");
  return (
    <>
      <h1 className="section-title mb-1 text-lg">你的品牌或帳號叫什麼？</h1>
      <p className="muted mb-4 text-[0.9rem]">粉絲會在活動頁和收到的信上看到這個名字。</p>
      <WorkspaceForm make={pick ? pickCode(pick) : undefined} />
    </>
  );
}
