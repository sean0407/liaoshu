"use client";

import { useActionState } from "react";
import { createSimulatedChannelAction, createTryOutChannelAction } from "@/app/actions/channels";
import type { ActionState } from "@/app/actions/types";
import { t } from "@/i18n/app";
import { ActionButton, ActionMessage, SubmitButton } from "./form-bits";

const initial: ActionState = {};

export function SimulatedChannelForm() {
  const [state, action] = useActionState(createSimulatedChannelAction, initial);
  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
        <div>
          <label className="label" htmlFor="sim-platform">
            平台
          </label>
          <select id="sim-platform" name="platform" className="field" defaultValue="instagram">
            <option value="instagram">Instagram</option>
            <option value="facebook">Facebook 粉專</option>
            <option value="line">LINE</option>
            <option value="threads">Threads</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="sim-name">
            帳號名稱
          </label>
          <input id="sim-name" name="name" required maxLength={60} placeholder="例如：小美選物（測試）" className="field" />
        </div>
        <SubmitButton className="btn">建立模擬帳號</SubmitButton>
      </div>
      <ActionMessage state={state} />
    </form>
  );
}

/** 還沒有帳號時，一鍵建立模擬帳號並直接往下走 */
export function TryOutButton({ next }: { next: string }) {
  return (
    <ActionButton action={createTryOutChannelAction} redirectTo={next} className="btn btn-primary">
      {t.tryOut.button}
    </ActionButton>
  );
}
