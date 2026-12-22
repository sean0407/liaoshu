"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { stopBroadcastAction } from "@/app/actions/broadcasts";
import { t } from "@/i18n/app";

const text = t.broadcasts;

export function StopBroadcast({ id }: { id: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <>
      <button
        type="button"
        className="btn btn-sm mt-3"
        disabled={pending}
        onClick={() => {
          if (!window.confirm(text.stopConfirm)) return;
          setError(null);
          startTransition(async () => {
            const result = await stopBroadcastAction(id).catch(() => ({ error: text.errors.stop }));
            if ("error" in result) setError(result.error);
            else startTransition(() => router.refresh());
          });
        }}
      >
        {pending ? text.stopping : text.stop}
      </button>
      {error ? (
        <p role="alert" className="mt-1 text-[0.88rem] text-alert">
          {error}
        </p>
      ) : null}
    </>
  );
}
