"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { removePushAction, savePushAction, testPushAction } from "@/app/actions/push";
import type { ActionState } from "@/app/actions/types";
import { t } from "@/i18n/app";
import { ActionMessage } from "./form-bits";

type Support = "loading" | "install" | "unsupported" | "ready";

const never = () => () => {};
function support(): Support {
  if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window) return "ready";
  // iPhone 與 iPad 要先加到主畫面，從主畫面打開才能收通知
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
  return apple ? "install" : "unsupported";
}

const register = () => navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
const readable = (subscription: PushSubscription) => {
  const { endpoint, keys } = subscription.toJSON();
  return { endpoint, p256dh: keys?.p256dh, auth: keys?.auth };
};

/** 這台裝置要不要收「有人在等你回覆」的通知 */
export function PushSettings({ publicKey }: { publicKey: string }) {
  const text = t.push;
  const available = useSyncExternalStore<Support>(never, support, () => "loading");
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<ActionState>({});

  // 已經開過的裝置重新登入後，把它接回現在的登入狀態
  useEffect(() => {
    if (available !== "ready" || Notification.permission !== "granted") return;
    let gone = false;
    (async () => {
      const subscription = await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
      if (!subscription || gone) return;
      const saved = await savePushAction(readable(subscription));
      if (!gone && saved.ok) setEndpoint(subscription.endpoint);
    })().catch(() => {});
    return () => {
      gone = true;
    };
  }, [available]);

  const run = async (work: () => Promise<ActionState>) => {
    setBusy(true);
    setState({});
    setState(await work().catch(() => ({ ok: false, error: text.failed })));
    setBusy(false);
  };

  const enable = async (): Promise<ActionState> => {
    if ((await Notification.requestPermission()) !== "granted") return { ok: false, error: text.denied };
    await register();
    const { pushManager } = await navigator.serviceWorker.ready;
    const options = { userVisibleOnly: true, applicationServerKey: publicKey };
    // 平台換過密鑰時舊的訂閱不能用，重新訂閱一次
    const subscription = await pushManager.subscribe(options).catch(async () => {
      await (await pushManager.getSubscription())?.unsubscribe();
      return pushManager.subscribe(options);
    });
    const result = await savePushAction(readable(subscription));
    if (result.ok) setEndpoint(subscription.endpoint);
    return result;
  };

  const disable = async (): Promise<ActionState> => {
    const result = await removePushAction(endpoint!);
    if (!result.ok) return result;
    await (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.unsubscribe();
    setEndpoint(null);
    return result;
  };

  if (available === "loading") return <div className="skeleton h-10" />;
  if (available === "install") {
    return (
      <div className="text-[0.93rem]">
        <p>{text.installFirst}</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          {text.installSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </div>
    );
  }
  if (available === "unsupported") return <p className="muted text-[0.93rem]">{text.unsupported}</p>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        {endpoint ? (
          <>
            <span className="status status-on">{text.enabled}</span>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => run(() => testPushAction(endpoint))}>
              {text.test}
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => run(disable)}>
              {text.disable}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(enable)}>
            {text.enable}
          </button>
        )}
      </div>
      <ActionMessage state={state} />
    </div>
  );
}
