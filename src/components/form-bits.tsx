"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { ActionState } from "@/app/actions/types";

export function SubmitButton({ children, className = "btn btn-primary" }: { children: ReactNode; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending}>
      {pending ? "處理中…" : children}
    </button>
  );
}

export function ActionMessage({ state }: { state: ActionState }) {
  if (state.error) {
    return (
      <p role="alert" className="notice notice-error">
        {state.error}
      </p>
    );
  }
  if (state.message) {
    return (
      <p role="status" className="notice notice-info">
        {state.message}
      </p>
    );
  }
  return null;
}

/** 按下後直接執行一個伺服器動作的按鈕；confirm 有值時先跳確認視窗，redirectTo 有值時成功後換到那一頁 */
export function ActionButton({
  action,
  children,
  confirm,
  redirectTo,
  className = "btn btn-sm",
}: {
  action: () => Promise<ActionState>;
  children: ReactNode;
  confirm?: string;
  redirectTo?: string;
  className?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        className={className}
        disabled={pending}
        onClick={() => {
          if (confirm && !window.confirm(confirm)) return;
          setError(null);
          startTransition(async () => {
            const result = await action();
            if (result.error) setError(result.error);
            else if (redirectTo) router.push(redirectTo);
            else router.refresh();
          });
        }}
      >
        {pending ? "處理中…" : children}
      </button>
      {error ? (
        <span role="alert" className="max-w-xs text-right text-[0.82rem] text-alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}
