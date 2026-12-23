"use client";

import { setAiPausedAction } from "@/app/actions/channels";
import { t } from "@/i18n/app";
import { ActionButton } from "./form-bits";

/** 一鍵暫停或恢復這個工作區全部帳號的 AI */
export function AiSwitch({ paused }: { paused: boolean }) {
  const text = t.inbox;
  return paused ? (
    <div className="notice notice-warn mb-5 flex flex-wrap items-center justify-between gap-3" role="status">
      <span className="min-w-0 flex-1 basis-52">{text.aiPaused}</span>
      <ActionButton action={setAiPausedAction.bind(null, false)}>{text.aiResume}</ActionButton>
    </div>
  ) : (
    <div className="mb-5">
      <ActionButton action={setAiPausedAction.bind(null, true)}>{text.aiPause}</ActionButton>
    </div>
  );
}
