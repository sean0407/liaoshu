"use client";

import { useActionState } from "react";
import { renameWorkspaceAction } from "@/app/actions/auth";
import type { ActionState } from "@/app/actions/types";
import { t } from "@/i18n/app";
import { ActionMessage, SubmitButton } from "./form-bits";

const initial: ActionState = {};

/** 修改品牌或帳號名稱 */
export function WorkspaceName({ name }: { name: string }) {
  const [state, action] = useActionState(renameWorkspaceAction, initial);
  return (
    <form action={action} className="max-w-md">
      <label className="label" htmlFor="workspace-name">
        {t.settings.name}
      </label>
      <div className="flex items-start gap-2">
        <input id="workspace-name" name="name" key={name} defaultValue={name} required maxLength={80} className="field min-w-0 flex-1" aria-describedby="workspace-name-hint" />
        <SubmitButton className="btn shrink-0">{t.settings.save}</SubmitButton>
      </div>
      <p id="workspace-name-hint" className="hint">
        {t.settings.nameHint}
      </p>
      <ActionMessage state={state} />
    </form>
  );
}
