import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { signOutAction } from "@/app/actions/auth";
import { TwoStep } from "@/components/two-step";
import { CloseAccount } from "@/components/close-account";
import { WorkspaceName } from "@/components/workspace-name";
import { PageHeader, PageSkeleton } from "@/components/page";
import { PushSettings } from "@/components/push-settings";
import { t } from "@/i18n/app";
import { isPlatformAdmin, requireContext } from "@/lib/auth";
import { adminDb } from "@/lib/db/client";
import { pushPublicKey } from "@/lib/push";
import { sessionCookie } from "@/lib/session-cookie";
import { twoStepState } from "@/lib/two-step";

export const metadata: Metadata = { title: t.nav.general };

async function Content() {
  const ctx = await requireContext();
  const [admin, twoStep] = await Promise.all([isPlatformAdmin(ctx.user.id), twoStepState((await sessionCookie.read())!, adminDb())]);
  const pushKey = pushPublicKey();

  return (
    <>
      <PageHeader title={t.nav.general} />

      <section className="panel mb-8 p-5" aria-labelledby="workspace-title">
        <h2 id="workspace-title" className="section-title mb-3">
          帳號
        </h2>
        <WorkspaceName name={ctx.workspace.name} />
        <dl className="mt-5 grid gap-x-6 gap-y-3 text-[0.93rem] sm:grid-cols-[8rem_1fr]">
          <dt className="muted">登入的 Email</dt>
          <dd className="break-all">{ctx.user.email || "—"}</dd>
        </dl>
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <form action={signOutAction}>
            <button type="submit" className="btn">
              {t.nav.signOut}
            </button>
          </form>
          {admin ? (
            <Link href="/admin" className="btn btn-ghost">
              {t.nav.admin}
            </Link>
          ) : null}
        </div>
      </section>

      <section id="two-step" className="panel mb-8 scroll-mt-4 p-5" aria-labelledby="two-step-title">
        <h2 id="two-step-title" className="section-title mb-1">
          {t.settings.twoStep.title}
        </h2>
        <p className="muted mb-4 max-w-2xl text-[0.93rem]">{t.settings.twoStep.intro}</p>
        <TwoStep enabled={twoStep?.enabled ?? false} codesLeft={twoStep?.codes_left ?? 0} needed={admin} />
      </section>

      {pushKey ? (
        <section id="notifications" className="panel mb-8 scroll-mt-4 p-5" aria-labelledby="push-title">
          <h2 id="push-title" className="section-title mb-1">
            {t.push.section}
          </h2>
          <p className="muted mb-4 max-w-2xl text-[0.93rem]">{t.push.intro}</p>
          <PushSettings publicKey={pushKey} />
        </section>
      ) : null}

      {ctx.role === "owner" ? (
        <section aria-labelledby="close-title">
          <h2 id="close-title" className="section-title mb-3">
            {t.settings.close.title}
          </h2>
          <CloseAccount />
        </section>
      ) : null}
    </>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}
