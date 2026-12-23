"use client";

import Link from "next/link";
import { useActionState, useState, useSyncExternalStore } from "react";
import {
  confirmLinkAction,
  createWorkspaceAction,
  requestPasswordResetAction,
  resendVerificationAction,
  signInAction,
  signUpAction,
  twoStepAction,
  updatePasswordAction,
} from "@/app/actions/auth";
import type { ActionState } from "@/app/actions/types";
import { prepareProof, takeProof } from "@/lib/proof-client";
import { sourceOf } from "@/lib/source";
import { ActionMessage, SubmitButton } from "./form-bits";

const initial: ActionState = {};

/** 註冊前先解防機器人的題目，開始填 Email 時就在背景算 */
async function signUpWithProof(prev: ActionState, formData: FormData): Promise<ActionState> {
  // 拿不到題目時照樣送出，由伺服器說明要再按一次
  formData.set("proof", await takeProof("signup").catch(() => ""));
  // 站內換頁不會重新載入，所以這裡還看得到最初打開的網址與前一頁，不必用 Cookie 記
  const opened = performance.getEntriesByType("navigation")[0]?.name || location.href;
  formData.set("source", sourceOf({ url: opened, referrer: document.referrer, userAgent: navigator.userAgent }));
  return signUpAction(prev, formData);
}

/** make：首頁選好的活動代號，一路帶到建立草稿 */
export function CredentialsForm({ mode, make }: { mode: "login" | "signup"; make?: string }) {
  const [state, action] = useActionState(mode === "login" ? signInAction : signUpWithProof, initial);
  // 註冊成功、等待驗證信：改成顯示說明與重寄按鈕
  if (mode === "signup" && state.ok && state.pendingEmail) {
    return (
      <div className="space-y-4">
        <ActionMessage state={state} />
        <ResendVerification email={state.pendingEmail} make={make} />
        <p className="muted text-center text-[0.9rem]">
          驗證完成後就可以
          <Link href="/login" className="font-medium text-jade-deep underline underline-offset-2">
            登入
          </Link>
          。
        </p>
      </div>
    );
  }
  const form = (
    <form action={action} className="space-y-4" onFocus={mode === "signup" ? () => prepareProof("signup") : undefined}>
      <MakeField make={make} />
      <div>
        <label className="label" htmlFor="email">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          className="field"
          defaultValue={state.email}
        />
      </div>
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <label className="label" htmlFor="password">
            密碼
          </label>
          {mode === "login" ? (
            <Link href="/forgot-password" className="text-[0.85rem] text-jade-deep underline underline-offset-2">
              忘記密碼？
            </Link>
          ) : null}
        </div>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete={mode === "login" ? "current-password" : "new-password"}
          minLength={8}
          required
          className="field"
        />
        {mode === "signup" ? <p className="hint">至少 8 個字元。</p> : null}
      </div>
      <ActionMessage state={state} />
      <SubmitButton className="btn btn-primary w-full">{mode === "login" ? "登入" : "建立帳號"}</SubmitButton>
      <p className="muted text-center text-[0.9rem]">
        {mode === "login" ? (
          <>
            還沒有帳號？
            <Link href="/signup" className="font-medium text-jade-deep underline underline-offset-2">
              免費註冊
            </Link>
          </>
        ) : (
          <>
            已經有帳號？
            <Link href="/login" className="font-medium text-jade-deep underline underline-offset-2">
              登入
            </Link>
          </>
        )}
      </p>
    </form>
  );
  if (mode === "login" && state.pendingEmail) {
    return (
      <div className="space-y-4">
        {form}
        <ResendVerification email={state.pendingEmail} />
      </div>
    );
  }
  return form;
}

/** 備用碼有英文字母，所以不能只開數字鍵盤 */
export function TwoStepForm() {
  const [state, action] = useActionState(twoStepAction, initial);
  return (
    <form action={action} className="space-y-4">
      <div>
        <label className="label" htmlFor="code">
          6 位數或備用碼
        </label>
        <input id="code" name="code" autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} required maxLength={40} autoFocus className="field" />
      </div>
      <ActionMessage state={state} />
      <SubmitButton className="btn btn-primary w-full">登入</SubmitButton>
    </form>
  );
}

const MakeField = ({ make }: { make?: string }) => (make ? <input type="hidden" name="make" value={make} /> : null);

export function WorkspaceForm({ make }: { make?: string }) {
  const [state, action] = useActionState(createWorkspaceAction, initial);
  return (
    <form action={action} className="space-y-4">
      <MakeField make={make} />
      <div>
        <label className="label" htmlFor="name">
          品牌或帳號名稱
        </label>
        <input id="name" name="name" required maxLength={80} placeholder="例如：小美選物" autoFocus className="field" />
        <p className="hint">之後可以改。</p>
      </div>
      <ActionMessage state={state} />
      <SubmitButton className="btn btn-primary w-full">開始使用</SubmitButton>
    </form>
  );
}

/** 重寄驗證信（不能放在別的表單裡面） */
export function ResendVerification({ email, make }: { email: string; make?: string }) {
  // 寄完後可以再寄一次：換 key 讓表單重新開始。
  const [round, setRound] = useState(0);
  return <ResendVerificationRound key={round} email={email} make={make} onAgain={() => setRound((r) => r + 1)} />;
}

function ResendVerificationRound({ email, make, onAgain }: { email: string; make?: string; onAgain: () => void }) {
  const [state, action] = useActionState(resendVerificationAction, initial);
  if (state.ok) {
    return (
      <div role="status" className="notice notice-info space-y-2">
        <p>{state.message}</p>
        <button type="button" className="text-[0.85rem] underline underline-offset-2" onClick={onAgain}>
          還是沒收到，再寄一次
        </button>
      </div>
    );
  }
  return (
    <form action={action} className="subpanel px-3 py-3 text-[0.9rem]">
      <input type="hidden" name="email" value={email} />
      <MakeField make={make} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="muted">沒收到驗證信？</span>
        <SubmitButton className="btn">重寄驗證信</SubmitButton>
      </div>
      {state.error ? (
        <p role="alert" className="notice notice-error mt-2">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}

export function ForgotPasswordForm() {
  const [round, setRound] = useState(0);
  return <ForgotPasswordRound key={round} onAgain={() => setRound((r) => r + 1)} />;
}

function ForgotPasswordRound({ onAgain }: { onAgain: () => void }) {
  const [state, action] = useActionState(requestPasswordResetAction, initial);
  if (state.ok) {
    return (
      <div className="space-y-4">
        <ActionMessage state={state} />
        <p className="muted flex flex-wrap justify-center gap-x-4 gap-y-1 text-[0.9rem]">
          <button type="button" className="underline underline-offset-2" onClick={onAgain}>
            沒收到，重新申請
          </button>
          <Link href="/login" className="font-medium text-jade-deep underline underline-offset-2">
            回到登入
          </Link>
        </p>
      </div>
    );
  }
  return (
    <form action={action} className="space-y-4">
      <div>
        <label className="label" htmlFor="email">
          Email
        </label>
        <input id="email" name="email" type="email" autoComplete="email" required className="field" />
        <p className="hint">輸入註冊用的 Email，我們會寄一封重設密碼的信給你。</p>
      </div>
      <ActionMessage state={state} />
      <SubmitButton className="btn btn-primary w-full">寄出重設密碼信</SubmitButton>
      <p className="muted text-center text-[0.9rem]">
        想起來了？
        <Link href="/login" className="font-medium text-jade-deep underline underline-offset-2">
          登入
        </Link>
      </p>
    </form>
  );
}

export function ResetPasswordForm({ make }: { make?: string }) {
  const [state, action] = useActionState(updatePasswordAction, initial);
  return (
    <form action={action} className="space-y-4">
      <MakeField make={make} />
      <div>
        <label className="label" htmlFor="password">
          新密碼
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={8}
          maxLength={72}
          required
          className="field"
        />
        <p className="hint">至少 8 個字元。設定完成後，其他裝置上的登入會被登出。</p>
      </div>
      <div>
        <label className="label" htmlFor="confirm">
          再輸入一次
        </label>
        <input
          id="confirm"
          name="confirm"
          type="password"
          autoComplete="new-password"
          minLength={8}
          maxLength={72}
          required
          className="field"
        />
      </div>
      <ActionMessage state={state} />
      <SubmitButton className="btn btn-primary w-full">設定新密碼</SubmitButton>
    </form>
  );
}

type LinkParams = { type: string; token: string; make?: string } | null;

const LINK_TYPES = new Set(["email", "recovery"]);
/** 只改網址 # 後面不會重新載入頁面，所以要聽 hashchange */
function subscribeHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

/** 信件連結的驗證碼放在網址的 # 後面，不會送到伺服器，也就不會留在主機紀錄裡 */
const readHash = () => window.location.hash;

function parseLinkParams(hash: string | null): LinkParams | undefined {
  if (hash === null) return undefined;
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const type = params.get("type") ?? "";
  const token = params.get("token") ?? "";
  return LINK_TYPES.has(type) && token.length > 0 && token.length <= 200 ? { type, token, make: params.get("make") ?? undefined } : null;
}

/** 驗證信、重設密碼信的落地頁：按下按鈕才驗證連結 */
export function ConfirmLink() {
  const raw = useSyncExternalStore(subscribeHash, readHash, () => null);
  const params = parseLinkParams(raw);
  if (params === undefined) return <p className="faint">載入中…</p>;
  if (params === null) {
    return (
      <div className="space-y-4">
        <p role="alert" className="notice notice-error">
          這個連結不完整或已經失效。請確認是否完整複製信中的連結，或重新申請一次。
        </p>
        <p className="muted text-center text-[0.9rem]">
          <Link href="/login" className="font-medium text-jade-deep underline underline-offset-2">
            回到登入
          </Link>
        </p>
      </div>
    );
  }
  const recovery = params.type === "recovery";
  return (
    <>
      <h1 className="section-title mb-2 text-lg">{recovery ? "重設密碼" : "完成 Email 驗證"}</h1>
      <p className="muted mb-4 text-[0.9rem]">
        {recovery ? "按下按鈕後，就可以設定新密碼。" : "按下按鈕完成驗證，就可以開始使用。"}
      </p>
      <ConfirmLinkForm key={raw} {...params} />
    </>
  );
}

function ConfirmLinkForm({ type, token, make }: { type: string; token: string; make?: string }) {
  const [state, action] = useActionState(confirmLinkAction, initial);
  const recovery = type === "recovery";
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="type" value={type} />
      <input type="hidden" name="token" value={token} />
      <MakeField make={make} />
      <ActionMessage state={state} />
      {state.error && !state.retryable ? (
        <p className="muted text-center text-[0.9rem]">
          <Link
            href={recovery ? "/forgot-password" : "/login"}
            className="font-medium text-jade-deep underline underline-offset-2"
          >
            {recovery ? "重新申請重設密碼" : "回到登入，重寄驗證信"}
          </Link>
        </p>
      ) : (
        <SubmitButton className="btn btn-primary w-full">{recovery ? "繼續設定新密碼" : "完成驗證"}</SubmitButton>
      )}
    </form>
  );
}
