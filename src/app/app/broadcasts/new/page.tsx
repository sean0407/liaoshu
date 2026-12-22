import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BroadcastForm } from "@/components/broadcast-form";
import { PageHeader } from "@/components/page";
import { t } from "@/i18n/app";
import { requireContext } from "@/lib/auth";
import { readParam } from "@/lib/contact-list";
import { newsletterReady } from "@/lib/email/send";
import { pageUrl } from "@/lib/pages/contact-link";
import { fanTags } from "@/lib/pages/lists";

export const metadata: Metadata = { title: t.broadcasts.create };

const text = t.broadcasts;

export default async function NewBroadcastPage({ searchParams }: PageProps<"/app/broadcasts/new">) {
  const [{ db, workspace, user }, params] = await Promise.all([requireContext(), searchParams]);
  const [channels, pages, tags, saved, pause] = await Promise.all([
    db.from("channels").select("id, name").eq("workspace_id", workspace.id).eq("platform", "line").eq("status", "connected").order("created_at"),
    db.from("activity_pages").select("id, slug, title, ends_at").eq("workspace_id", workspace.id).eq("status", "live").order("created_at", { ascending: false }).limit(50),
    fanTags(db, workspace.id),
    db.from("workspaces").select("mail_address").eq("id", workspace.id).single(),
    db.from("email_pauses").select("reason").eq("workspace_id", workspace.id).is("released_at", null).maybeSingle(),
  ]);
  const mail = newsletterReady() ? { replyTo: user.email, address: saved.data?.mail_address ?? "", paused: (pause.data?.reason ?? null) as "bounced" | "complained" | null } : null;
  // 還沒連好 LINE、也不能寄信時，紀錄頁會說明下一步
  if (!channels.data?.length && !mail) redirect("/app/broadcasts");
  const wanted = readParam(params.tag, 200);
  const now = new Date();
  return (
    <>
      <Link href="/app/broadcasts" className="text-[0.88rem] text-ink-soft underline underline-offset-2">
        {text.back}
      </Link>
      <PageHeader title={text.create} />
      <BroadcastForm
        key={wanted}
        channels={channels.data ?? []}
        tags={[...new Set([...(wanted ? [wanted] : []), ...tags])]}
        pages={(pages.data ?? []).filter((p) => !p.ends_at || new Date(p.ends_at) > now).map((p) => ({ id: p.id, title: p.title, url: pageUrl(p.slug) }))}
        initialTag={wanted}
        mail={mail}
      />
    </>
  );
}
