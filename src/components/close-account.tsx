"use client";

import { useActionState } from "react";
import { closeAccountAction } from "@/app/actions/auth";
import type { ActionState } from "@/app/actions/types";
import { t } from "@/i18n/app";
import { ActionMessage, SubmitButton } from "./form-bits";

const text = t.settings.close;
const initial: ActionState = {};

/** 刪除帳號：先收起來，打開後說明會發生什麼事、提醒下載名單，再輸入密碼 */
export function CloseAccount() {
  const [state, action] = useActionState(closeAccountAction, initial);
  return (
    <details className="panel p-5">
      <summary className="cursor-pointer font-medium">{text.open}</summary>
      <div className="mt-4 max-w-2xl">
        <p>{text.intro}</p>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {text.effects.map((effect) => (
            <li key={effect}>{effect}</li>
          ))}
        </ul>
        <p className="mt-4">{text.download}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <a className="btn" href="/app/fans/export" download>
            {text.fans}
          </a>
          <a className="btn" href="/app/contacts/export" download>
            {text.contacts}
          </a>
        </div>
        <form action={action} className="mt-6 max-w-md space-y-3">
          <div>
            <label className="label" htmlFor="close-password">
              {text.password}
            </label>
            <input id="close-password" name="password" type="password" autoComplete="current-password" required maxLength={500} className="field" />
          </div>
          <ActionMessage state={state} />
          <SubmitButton className="btn btn-danger">{text.submit}</SubmitButton>
        </form>
      </div>
    </details>
  );
}
