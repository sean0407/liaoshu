"use client";

import { ErrorScreen } from "@/components/error-screen";
import { t } from "@/i18n/app";

export default function SiteError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="flex flex-1 items-center px-5 py-12">
      <ErrorScreen error={error} retry={retry} home={{ href: "/", label: t.failure.toHome }} />
    </main>
  );
}
