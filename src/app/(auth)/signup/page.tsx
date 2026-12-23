import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CredentialsForm } from "@/components/auth-form";
import { pickCode, readPick, starterPage } from "@/content/starters";
import { getSession, hasWorkspace } from "@/lib/auth";

export const metadata: Metadata = { title: "免費註冊", alternates: { canonical: "/signup" } };

export default async function SignupPage({ searchParams }: PageProps<"/signup">) {
  // 從首頁帶來的活動代號。認不得就當作沒有
  const pick = readPick((await searchParams).make);
  const make = pick ? pickCode(pick) : undefined;
  if (await getSession()) {
    if (!make) redirect("/app");
    // 驗證完信箱還沒取名字就離開的人，回來也要接得上
    redirect((await hasWorkspace()) ? `/app/pages/new?make=${make}` : `/onboarding?make=${make}`);
  }
  return (
    <>
      <h1 className="section-title mb-1 text-lg">建立帳號</h1>
      <p className="muted mb-4 text-[0.9rem]">{pick ? `「${starterPage(pick).title}」會幫你存成草稿。免費版不用綁卡。` : "免費版不用綁卡。"}</p>
      <CredentialsForm mode="signup" make={make} />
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
