import type { Metadata } from "next";
import { MyData } from "@/components/pages/my-data";
import { fanText } from "@/i18n/fan";
import { fanLocale } from "@/lib/fan-locale";

// 粉絲查看、更正、刪除自己的資料。代碼在網址 # 後面，伺服器看不到，由畫面讀出來再送。

export async function generateMetadata(): Promise<Metadata> {
  return { title: fanText(await fanLocale()).mine.title, robots: { index: false }, referrer: "no-referrer" };
}

export default async function MyDataPage() {
  const locale = await fanLocale();
  return (
    <main lang={locale === "en" ? "en" : "zh-Hant"} style={locale === "en" ? { fontFamily: "system-ui, sans-serif" } : undefined} className="mx-auto w-full max-w-xl px-5 py-12">
      <h1 className="page-title">{fanText(locale).mine.title}</h1>
      <MyData locale={locale} />
    </main>
  );
}
