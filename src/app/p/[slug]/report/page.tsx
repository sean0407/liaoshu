import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { FanShell } from "@/components/pages/page-chat";
import { ReportForm } from "@/components/pages/report-form";
import { fanText } from "@/i18n/fan";
import { adminDb } from "@/lib/db/client";
import { getPublicPage } from "@/lib/pages/entries";

const load = cache(async (slug: string) => {
  await connection();
  return (await getPublicPage(adminDb(), slug))?.page ?? null;
});

export async function generateMetadata({ params }: PageProps<"/p/[slug]/report">): Promise<Metadata> {
  const page = await load((await params).slug);
  return { title: { absolute: page ? fanText(page.locale).report.title : "404" }, robots: { index: false } };
}

export default async function ReportPage({ params }: PageProps<"/p/[slug]/report">) {
  const page = await load((await params).slug);
  if (!page) notFound();
  const text = fanText(page.locale).report;
  return (
    <FanShell theme={page.theme} locale={page.locale} organizer={page.organizer} title={page.title}>
      <div className="fan-bubble fan-bubble-host">
        <h2 className="font-bold">{text.title}</h2>
        <a href={`/p/${page.slug}`} className="mt-1 inline-block underline underline-offset-2">
          {text.back}
        </a>
      </div>
      <ReportForm slug={page.slug} locale={page.locale} />
    </FanShell>
  );
}
