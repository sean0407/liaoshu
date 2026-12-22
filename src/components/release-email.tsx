"use client";

import { useState, useTransition } from "react";
import { releaseEmailAction } from "@/app/actions/admin";

export function ReleaseEmail({ workspaceId, name }: { workspaceId: string; name: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <>
      <button
        type="button"
        className="btn btn-sm"
        disabled={pending}
        onClick={() => {
          if (!window.confirm(`確認「${name}」的名單來源沒有問題，要恢復電子報嗎？`)) return;
          startTransition(async () => {
            const result = await releaseEmailAction(workspaceId).catch(() => ({ ok: false, message: "無法恢復，請再試一次。" }));
            setError(result?.ok ? null : (result?.message ?? "無法恢復，請再試一次。"));
          });
        }}
      >
        {pending ? "處理中…" : "恢復電子報"}
      </button>
      {error ? (
        <p role="alert" className="mt-1 text-[0.88rem] text-alert">
          {error}
        </p>
      ) : null}
    </>
  );
}
