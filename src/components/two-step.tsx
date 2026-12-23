"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { disableTwoStepAction, enableTwoStepAction, startTwoStepAction } from "@/app/actions/auth";
import { t } from "@/i18n/app";
import { ActionMessage, SubmitButton } from "./form-bits";

const text = t.settings.twoStep;

/** 兩步驟驗證：開啟（密碼 → 掃描 → 驗證碼 → 備用碼）或關閉 */
export function TwoStep({ enabled, codesLeft, needed }: { enabled: boolean; codesLeft: number; needed: boolean }) {
  // 開啟後要先留在備用碼的畫面，存好了才換成「已開啟」
  const [saving, setSaving] = useState(false);
  if (enabled && !saving) return <TurnOff codesLeft={codesLeft} />;
  return (
    <>
      {needed && !saving ? <p className="notice notice-info mb-4">{text.needed}</p> : null}
      <TurnOn onCodes={() => setSaving(true)} onSaved={() => setSaving(false)} />
    </>
  );
}

function TurnOn({ onCodes, onSaved }: { onCodes: () => void; onSaved: () => void }) {
  const [started, start] = useActionState(startTwoStepAction, {});
  const [enabled, enable] = useActionState(async (prev: Awaited<ReturnType<typeof enableTwoStepAction>>, form: FormData) => {
    const next = await enableTwoStepAction(prev, form);
    if (next.codes) onCodes();
    return next;
  }, {});

  if (enabled.codes) return <BackupCodes codes={enabled.codes} onSaved={onSaved} />;
  if (!started.setup) {
    return (
      <details>
        <summary className="cursor-pointer font-medium">{text.open}</summary>
        <form action={start} className="mt-4 max-w-md space-y-3">
          <div>
            <label className="label" htmlFor="two-step-password">
              {text.password}
            </label>
            <input id="two-step-password" name="password" type="password" autoComplete="current-password" required maxLength={500} className="field" />
          </div>
          <ActionMessage state={started} />
          <SubmitButton>{text.start}</SubmitButton>
        </form>
      </details>
    );
  }
  const { qr, link, secret } = started.setup;
  return (
    <div className="max-w-md space-y-4">
      <p className="muted text-[0.93rem]">{text.app}</p>
      <div>
        <p>{text.scan}</p>
        {/* eslint-disable-next-line @next/next/no-img-element -- 伺服器產生的 SVG，不需要圖片最佳化 */}
        <img src={`data:image/svg+xml,${encodeURIComponent(qr)}`} alt={text.qrAlt} width={192} height={192} className="mt-2 rounded-lg bg-white" />
        <a href={link} className="btn mt-3">
          {text.samePhone}
        </a>
      </div>
      <p>
        {text.manual}
        <code className="mt-1 block select-all">{secret.match(/.{1,4}/g)!.join(" ")}</code>
      </p>
      <form action={enable} className="space-y-3">
        <div>
          <label className="label" htmlFor="two-step-first">
            {text.firstCode}
          </label>
          <input id="two-step-first" name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={10} className="field" />
        </div>
        <ActionMessage state={enabled} />
        <SubmitButton>{text.confirm}</SubmitButton>
      </form>
    </div>
  );
}

function BackupCodes({ codes, onSaved }: { codes: string[]; onSaved: () => void }) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  return (
    <div className="max-w-md space-y-4" role="status">
      <p className="font-medium">{text.codesTitle}</p>
      <p className="text-[0.93rem]">{text.codesIntro}</p>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono select-all">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn"
          onClick={async () => {
            // 不能複製時（例如瀏覽器不允許），上面的備用碼還是選得起來
            await navigator.clipboard.writeText(codes.join("\n")).then(() => setCopied(true), () => {});
          }}
        >
          {copied ? text.copied : text.copy}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            onSaved();
            router.refresh();
          }}
        >
          {text.saved}
        </button>
      </div>
    </div>
  );
}

function TurnOff({ codesLeft }: { codesLeft: number }) {
  const [state, action] = useActionState(disableTwoStepAction, {});
  return (
    <div className="space-y-4">
      <p>
        <strong>{text.on}</strong>。{text.left(codesLeft)}
      </p>
      <details>
        <summary className="cursor-pointer font-medium">{text.off}</summary>
        <form action={action} className="mt-4 max-w-md space-y-3">
          <div>
            <label className="label" htmlFor="two-step-off-password">
              {text.password}
            </label>
            <input id="two-step-off-password" name="password" type="password" autoComplete="current-password" required maxLength={500} className="field" />
          </div>
          <div>
            <label className="label" htmlFor="two-step-off-code">
              {text.code}
            </label>
            <input id="two-step-off-code" name="code" autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} required maxLength={40} className="field" />
          </div>
          <ActionMessage state={state} />
          <SubmitButton className="btn btn-danger">{text.off}</SubmitButton>
        </form>
      </details>
    </div>
  );
}
