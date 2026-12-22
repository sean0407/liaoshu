import type { Metadata } from "next";
import Link from "next/link";
import { LineSetupForm } from "@/components/line-setup";
import { PageHeader } from "@/components/page";
import { t } from "@/i18n/app";
import { requireContext } from "@/lib/auth";
import { isUuid, readParam } from "@/lib/contact-list";

export const metadata: Metadata = { title: t.line.title };

export default async function LinePage({ searchParams }: PageProps<"/app/channels/line">) {
  const [ctx, params] = await Promise.all([requireContext(), searchParams]);
  const id = readParam(params.id);
  const { data: channel } = isUuid(id)
    ? await ctx.db.from("channels").select("id, name, status, status_detail").eq("id", id).eq("platform", "line").eq("mode", "live").maybeSingle()
    : { data: null };
  return (
    <>
      <p className="mb-3 text-[0.9rem]">
        <Link href="/app/channels" className="text-ink-soft underline underline-offset-2 hover:text-ink">
          {t.line.back}
        </Link>
      </p>
      <PageHeader title={t.line.title} description={t.line.description} />
      <LineSetupForm key={channel?.id ?? "new"} channel={channel ? { id: channel.id, name: channel.name, problem: channel.status === "connected" ? null : (channel.status_detail ?? t.line.unfinished) } : null} />
    </>
  );
}
