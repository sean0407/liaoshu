import type { Metadata } from "next";
import { headers } from "next/headers";
import { Unsubscribe } from "@/components/pages/unsubscribe";
import { fanText } from "@/i18n/fan";
import { adminDb } from "@/lib/db/client";
import { readUnsubscribeToken } from "@/lib/email/newsletter";
import { maskEmail } from "@/lib/pages/line-entry";

// 粉絲從電子報裡的連結打開。只看得到寄件的商家和遮過的信箱。

const locale = async () => (/^zh/i.test((await headers()).get("accept-language") ?? "zh") ? "zh-TW" : "en") as "zh-TW" | "en";

export async function generateMetadata(): Promise<Metadata> {
  return { title: fanText(await locale()).unsubscribe.title, robots: { index: false }, referrer: "no-referrer" };
}

export default async function UnsubscribePage({ params }: PageProps<"/u/[token]">) {
  const { token } = await params;
  const language = await locale();
  const text = fanText(language).unsubscribe;
  const point = readUnsubscribeToken(token);
  const { data, error } = point ? await adminDb().from("contact_points").select("value, opted_out_at, workspaces (name)").eq("id", point).eq("kind", "email").maybeSingle() : { data: null, error: null };
  if (error) throw new Error(`無法讀取訂閱狀態：${error.message}`);
  return (
    <main lang={language === "en" ? "en" : "zh-Hant"} style={language === "en" ? { fontFamily: "system-ui, sans-serif" } : undefined} className="mx-auto w-full max-w-md px-5 py-16">
      {data ? (
        <Unsubscribe token={token} organizer={data.workspaces.name} email={maskEmail(data.value)} done={data.opted_out_at !== null} locale={language} />
      ) : (
        <>
          <h1 className="page-title">{text.missingTitle}</h1>
          <p className="mt-3">{text.missingBody}</p>
        </>
      )}
    </main>
  );
}
