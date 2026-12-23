"use client";

import { useState, useTransition } from "react";
import { moderateAction, type Moderation } from "@/app/actions/admin";
import { t } from "@/i18n/app";

const CONFIRM: Partial<Record<Moderation, string>> = { block: t.reports.blockConfirm, unblock: t.reports.unblockConfirm, suspend: t.reports.suspendConfirm, restore: t.reports.restoreConfirm };

/** 平台管理員處理檢舉與停用帳號的按鈕。id 是活動（block、unblock、dismiss）或工作區（suspend、restore）。 */
export function ModerationButtons({ name, actions }: { name: string; actions: { kind: Moderation; id: string }[] }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {actions.map(({ kind, id }) => (
          <button
            key={kind}
            type="button"
            className="btn btn-sm"
            disabled={pending}
            onClick={() => {
              const question = CONFIRM[kind];
              if (question && !window.confirm(`${name}\n\n${question}`)) return;
              startTransition(async () => {
                const result = await moderateAction(kind, id).catch(() => null);
                setError(result?.ok ? null : (result?.message ?? t.reports.failed));
              });
            }}
          >
            {t.reports[kind]}
          </button>
        ))}
      </div>
      {error ? (
        <p role="alert" className="mt-1 text-[0.88rem] text-alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
