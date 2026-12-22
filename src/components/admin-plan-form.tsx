"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setWorkspacePlanAction } from "@/app/actions/admin";

/** 平台管理頁每一列的「改方案」：選方案後按「更新方案」 */
export function WorkspacePlanForm({
  workspaceId,
  workspaceName,
  currentPlan,
  plans,
}: {
  workspaceId: string;
  workspaceName: string;
  currentPlan: string;
  plans: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [plan, setPlan] = useState(currentPlan);
  const [syncedPlan, setSyncedPlan] = useState(currentPlan);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // 伺服器上的方案變了（例如別的管理員改過）就把選單對齊，避免選單顯示舊的方案。
  if (syncedPlan !== currentPlan) {
    setSyncedPlan(currentPlan);
    setPlan(currentPlan);
  }

  const selectId = `plan-${workspaceId}`;

  return (
    <form
      className="flex flex-col gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        setMessage(null);
        startTransition(async () => {
          try {
            const result = await setWorkspacePlanAction(workspaceId, plan);
            if (result.error) {
              setError(`${result.error}請重新整理頁面後再試一次。`);
              return;
            }
            setMessage(result.message ?? "已更新方案。");
            router.refresh();
          } catch {
            setError("沒有連上伺服器，方案沒有更新。請確認網路後再試一次。");
          }
        });
      }}
    >
      <div className="flex items-center gap-2">
        <label className="sr-only" htmlFor={selectId}>
          「{workspaceName}」的方案
        </label>
        <select
          id={selectId}
          className="field min-h-8 w-auto py-1 text-[0.88rem]"
          value={plan}
          disabled={pending}
          onChange={(event) => {
            setPlan(event.target.value);
            setError(null);
            setMessage(null);
          }}
        >
          {plans.map((option) => (
            <option key={option.id} value={option.id}>
              {option.name}
            </option>
          ))}
        </select>
        <button type="submit" className="btn btn-sm" disabled={pending || plan === currentPlan}>
          {pending ? "處理中…" : "更新方案"}
        </button>
      </div>
      {error ? (
        <span role="alert" className="max-w-xs text-[0.82rem] text-alert">
          {error}
        </span>
      ) : message ? (
        <span role="status" className="text-[0.82rem] text-jade-deep">
          {message}
        </span>
      ) : null}
    </form>
  );
}
