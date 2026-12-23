"use client";

import { ErrorScreen } from "@/components/error-screen";
import { t } from "@/i18n/app";

export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorScreen error={error} retry={retry} home={{ href: "/app", label: t.failure.toOverview }} />;
}
