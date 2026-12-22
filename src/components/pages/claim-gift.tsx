"use client";

import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { confirmEntryAction } from "@/app/actions/public-page";
import { fanText } from "@/i18n/fan";
import type { ConfirmResult } from "@/lib/pages/entries";
import type { PublicPage } from "@/lib/pages/types";
import { BRAND } from "@/lib/brand";
import { LineInviteCard } from "./line-invite";
import { DrawJoined, FanError, FanShell, GiftBubble } from "./page-chat";

// 驗證信連到這裡。代碼在網址 # 後面，要粉絲自己按下按鈕才會確認，
// 避免信箱的自動掃描把連結用掉，或沒有本人同意就進名單。

function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

export function ClaimGift({ page }: { page: PublicPage }) {
  const token = useSyncExternalStore(
    subscribe,
    () => window.location.hash.slice(1),
    () => null,
  );
  return (
    <FanShell theme={page.theme} locale={page.locale} organizer={page.organizer} title={page.title}>
      {token === null ? (
        <div className="fan-bubble fan-bubble-host">
          <p>{fanText(page.locale).loading}</p>
          <noscript>{fanText(page.locale).needScript}</noscript>
        </div>
      ) : (
        <ClaimForm key={token} token={token} page={page} />
      )}
    </FanShell>
  );
}

function ClaimForm({ token, page }: { token: string; page: PublicPage }) {
  const text = fanText(page.locale);
  const wording = page.draw ? text.draw : text;
  const [result, setResult] = useState<ConfirmResult | null>(null);
  const [pending, startTransition] = useTransition();

  // 按鈕按完就消失，把焦點移到禮物，鍵盤與讀屏使用者才不會回到頁首。
  const gift = useRef<HTMLDivElement>(null);
  const done = result?.ok === true;
  useEffect(() => {
    if (done) gift.current?.focus();
  }, [done]);

  if (!token) return <FanError>{text.errors.link}</FanError>;
  if (result?.ok) {
    return (
      <div role="status" ref={gift} tabIndex={-1} className="fan-stop">
        {result.gift.again ? <p className="fan-bubble fan-bubble-host">{wording.alreadyDone}</p> : null}
        {page.draw ? (
          <DrawJoined page={page} thanks={result.gift.thanks} />
        ) : (
          <GiftBubble text={text} giftName={result.gift.giftName} thanks={result.gift.thanks} giftUrl={result.gift.giftUrl} />
        )}
        {result.invite ? (
          <div className="mt-6 flex flex-col gap-3">
            <div className="fan-bubble fan-bubble-host">
              <p className="font-bold">{text.line.offer(page.organizer)}</p>
              <p className="mt-1">{text.line.offerConsent(page.organizer)}</p>
            </div>
            <LineInviteCard invite={result.invite} text={text} />
            <details className="fan-details">
              <summary>{text.consentMore}</summary>
              <p>
                {text.line.consentDetail(page.organizer, BRAND.name)}{" "}
                <a href="/privacy" target="_blank" rel="noopener">
                  {text.privacy}
                </a>
              </p>
            </details>
          </div>
        ) : null}
      </div>
    );
  }
  const canRetry = !result || result.error === "unavailable";
  return (
    <>
      <div className="fan-bubble fan-bubble-host">
        <p className="font-bold">{wording.confirmTitle}</p>
        <p className="mt-1">{wording.confirmHint(page.organizer)}</p>
      </div>
      {result ? <FanError>{text.errors[result.error]}</FanError> : null}
      {canRetry ? (
        <button
          type="button"
          className="fan-button"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              setResult(await confirmEntryAction(page.slug, token).catch(() => ({ ok: false as const, error: "unavailable" as const })));
            })
          }
        >
          {pending ? text.confirming : wording.confirmButton}
        </button>
      ) : null}
    </>
  );
}
