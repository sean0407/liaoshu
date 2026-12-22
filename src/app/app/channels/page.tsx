import type { Metadata } from "next";
import { Suspense } from "react";
import { removeChannelAction } from "@/app/actions/channels";
import { SimulatedChannelForm } from "@/components/channel-forms";
import { ActionButton } from "@/components/form-bits";
import { ChannelName, formatDateTime, PageHeader, PageSkeleton } from "@/components/page";
import { requireContext } from "@/lib/auth";
import { adminDb } from "@/lib/db/client";
import { metaConfigured } from "@/lib/meta/oauth";

export const metadata: Metadata = { title: "社群帳號" };

function ConnectResult({ params }: { params: Record<string, string | string[] | undefined> }) {
  const result = typeof params.meta === "string" ? params.meta : null;
  if (!result) return null;
  const num = (key: string) => Number(typeof params[key] === "string" ? params[key] : 0) || 0;
  const messages: Record<string, { tone: string; text: string }> = {
    "not-configured": { tone: "notice-warn", text: "這個平台的帳號連結還沒開通，目前只能使用模擬帳號。" },
    "state-mismatch": { tone: "notice-error", text: "授權驗證失敗，請再連結一次。" },
    cancelled: { tone: "notice-warn", text: "你取消了授權，沒有連結任何帳號。" },
    "token-failed": { tone: "notice-error", text: "無法向 Meta 取得授權，請再試一次。" },
    failed: { tone: "notice-error", text: "暫時無法連結帳號，請稍後再試一次。" },
    "no-accounts": { tone: "notice-warn", text: "沒有收到任何帳號。授權時要勾選帳號，而且 Instagram 要是商業或創作者帳號。" },
  };
  if (result === "connected") {
    const parts = [`已連結 ${num("connected")} 個帳號。`];
    if (num("limit") > 0) parts.push(`有 ${num("limit")} 個帳號因為超過方案上限沒有連結。`);
    if (num("taken") > 0) parts.push(`有 ${num("taken")} 個帳號已經連結在別的工作區。`);
    if (num("failed") > 0) parts.push(`有 ${num("failed")} 個帳號沒有連結成功，請再連結一次。`);
    if (num("more") > 0) parts.push(`還有 ${num("more")} 個帳號還沒處理，再連結一次就會接著做。`);
    return <p className="notice notice-info mb-5">{parts.join("")}</p>;
  }
  const message = messages[result];
  return message ? <p className={`notice ${message.tone} mb-5`}>{message.text}</p> : null;
}

async function Content({ searchParams }: { searchParams: PageProps<"/app/channels">["searchParams"] }) {
  const [ctx, params] = await Promise.all([requireContext(), searchParams]);
  const { data: channels } = await ctx.db
    .from("channels")
    .select("id, name, username, platform, mode, status, status_detail, created_at")
    .order("created_at", { ascending: true });
  const list = channels ?? [];
  const liveCount = list.filter((c) => c.mode === "live").length;
  const ready = { instagram: metaConfigured("instagram"), facebook: metaConfigured("facebook") };
  const configured = ready.instagram || ready.facebook;
  // 授權期限只有伺服器讀得到；上面的清單已經確認是自己工作區的帳號。
  const live = list.filter((c) => c.mode === "live").map((c) => c.id);
  const { data: secrets } = live.length > 0 ? await adminDb().from("channel_secrets").select("channel_id, token_expires_at").in("channel_id", live) : { data: [] };
  const soon = new Date().getTime() + 14 * 86_400_000;
  const expiring = new Map((secrets ?? []).filter((s) => s.token_expires_at && Date.parse(s.token_expires_at) < soon).map((s) => [s.channel_id, s.token_expires_at]));

  return (
    <>
      <PageHeader
        title="社群帳號"
        description="連結 Instagram 專業帳號與 Facebook 粉專後，留言回覆與私訊流程才會對真實顧客生效。"
        actions={
          configured ? (
            <>
              {ready.instagram ? (
                <a href="/api/meta/connect?platform=instagram" className="btn btn-primary">
                  連結 Instagram
                </a>
              ) : null}
              {ready.facebook ? (
                <a href="/api/meta/connect?platform=facebook" className="btn btn-primary">
                  連結 Facebook 粉專
                </a>
              ) : null}
            </>
          ) : null
        }
      />
      <ConnectResult params={params} />

      {!configured ? (
        <div className="notice notice-warn mb-6">
          <p className="font-medium">真實帳號連結尚未開通</p>
          <p className="mt-1">
            要連結真實的 Instagram／Facebook 帳號，平台需要先完成 Meta 開發者 App 的設定與審查。在那之前，你可以用下方的模擬帳號把留言回覆與流程完整測試一遍，開通後設定可以直接沿用。
          </p>
        </div>
      ) : null}

      <section className="panel mb-8 overflow-x-auto">
        {list.length === 0 ? (
          <p className="muted px-5 py-8 text-center">還沒有任何帳號。先建立一個模擬帳號試試看。</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>帳號</th>
                <th>狀態</th>
                <th>加入時間</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((channel) => (
                <tr key={channel.id}>
                  <td>
                    <ChannelName channel={channel} />
                    {channel.username ? <span className="faint ml-2 text-[0.82rem]">@{channel.username}</span> : null}
                  </td>
                  <td>
                    {channel.status === "connected" ? (
                      <span className="status status-on">{channel.mode === "simulated" ? "可測試" : "已連結"}</span>
                    ) : (
                      <span className="status status-alert" title={channel.status_detail ?? undefined}>
                        {channel.status_detail ?? "連結中斷，請重新連結"}
                      </span>
                    )}
                    {expiring.has(channel.id) ? <p className="mt-1 text-[0.86rem] text-alert">授權 {formatDateTime(expiring.get(channel.id))} 到期，請再連結一次。</p> : null}
                  </td>
                  <td className="muted whitespace-nowrap">{formatDateTime(channel.created_at)}</td>
                  <td className="text-right">
                    <ActionButton
                      action={removeChannelAction.bind(null, channel.id)}
                      confirm={`確定要移除「${channel.name}」嗎？這個帳號的留言回覆、私訊名單與對話紀錄會一起刪除，無法復原。`}
                      className="btn btn-sm btn-danger"
                    >
                      移除
                    </ActionButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="panel p-5">
        <h2 className="section-title">建立模擬帳號</h2>
        <p className="muted mt-1 mb-4 text-[0.9rem]">
          模擬帳號不會連到真實的 Instagram 或 Facebook，用來在「模擬測試」頁扮演顧客留言、傳訊，確認留言回覆與流程的效果。不佔方案的帳號額度。
        </p>
        <SimulatedChannelForm />
      </section>

      <p className="faint mt-4 text-[0.84rem]">
        {ctx.plan.name}可連結 {ctx.plan.channels === null ? "不限數量的" : `${ctx.plan.channels} 個`}真實帳號，目前已連結 {liveCount} 個。
      </p>
    </>
  );
}

export default function ChannelsPage(props: PageProps<"/app/channels">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content searchParams={props.searchParams} />
    </Suspense>
  );
}
