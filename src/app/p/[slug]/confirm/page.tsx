import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { ClaimGift } from "@/components/pages/claim-gift";
import { fanText } from "@/i18n/fan";
import { getPublicPage } from "@/lib/pages/entries";
import { adminDb } from "@/lib/supabase/admin";

export const instant = false;

const load = cache(async (slug: string) => {
  await connection();
  return getPublicPage(adminDb(), slug);
});

export async function generateMetadata({ params }: PageProps<"/p/[slug]/confirm">): Promise<Metadata> {
  const found = await load((await params).slug);
  const text = found && fanText(found.page.locale);
  const title = found && text ? { absolute: `${(found.page.draw ? text.draw : text).confirmTitle}｜${found.page.organizer}` } : "404";
  return { title, robots: { index: false }, referrer: "no-referrer" };
}

export default async function ConfirmEntryPage({ params }: PageProps<"/p/[slug]/confirm">) {
  const found = await load((await params).slug);
  if (!found) notFound();
  return <ClaimGift page={found.page} />;
}
