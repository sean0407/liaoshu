import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { t } from "@/i18n/app";
import { removeChannelAction } from "@/app/actions/channels";
import { SimulatedChannelForm } from "@/components/channel-forms";
import { ActionButton } from "@/components/form-bits";
import { List, ListItem } from "@/components/list";
import { ChannelName, formatDateTime, PageHeader, PageSkeleton } from "@/components/page";
import { requireContext } from "@/lib/auth";
import { adminDb } from "@/lib/db/client";
import { must } from "@/lib/db/must";
import { metaConfigured } from "@/lib/meta/oauth";

export const metadata: Metadata = { title: t.nav.channels };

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
  const list = await ctx.db
    .from("channels")
    .select("id, name, username, platform, mode, status, status_detail, created_at")
    .order("created_at", { ascending: true })
    .then(must);
  const ready = { instagram: metaConfigured("instagram"), facebook: metaConfigured("facebook"), threads: metaConfigured("threads") };
  const configured = ready.instagram || ready.facebook;
  // 授權期限只有伺服器讀得到；上面的清單已經確認是自己工作區的帳號。
  const live = list.filter((c) => c.mode === "live").map((c) => c.id);
  const { data: secrets } = live.length > 0 ? await adminDb().from("channel_secrets").select("channel_id, token_expires_at").in("channel_id", live) : { data: [] };
  const soon = new Date().getTime() + 14 * 86_400_000;
  const expiring = new Map((secrets ?? []).filter((s) => s.token_expires_at && Date.parse(s.token_expires_at) < soon).map((s) => [s.channel_id, s.token_expires_at]));

  return (
    <>
      <PageHeader
        title={t.nav.channels}
        actions={
            <>
              <Link href="/app/channels/line" className="btn btn-primary">
                {t.line.connect}
              </Link>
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
              {ready.threads ? (
                <a href="/api/meta/connect?platform=threads" className="btn btn-primary">
                  {t.threads.connect}
                </a>
              ) : null}
            </>
        }
      />
      <ConnectResult params={params} />

      {!configured ? (
        <div className="notice notice-warn mb-6">
          <p className="font-medium">Instagram 和 Facebook 還沒開通</p>
          <p className="mt-1">
            我們還在等 Meta 審查，LINE 現在就能連。留言回覆可以先用下面的模擬帳號設定好，開通後直接沿用。
          </p>
        </div>
      ) : null}

      {list.length > 0 ? (
        <div className="mb-8">
          <List label={t.nav.channels}>
            {list.map((channel) => (
              <ListItem
                key={channel.id}
                title={<ChannelName channel={channel} />}
                status={
                  <span className={`status ${channel.status === "connected" ? "status-on" : "status-alert"}`}>
                    {channel.status === "connected" ? (channel.mode === "simulated" ? "可測試" : "已連結") : "還不能用"}
                  </span>
                }
                actions={
                  <>
                    {channel.mode === "simulated" ? (
                      <Link href={`/app/simulator?channel=${channel.id}`} className="btn btn-sm">
                        {t.line.simulate}
                      </Link>
                    ) : null}
                    {channel.platform === "line" && channel.mode === "live" ? (
                      <Link href={`/app/channels/line?id=${channel.id}`} className="btn btn-sm">
                        {t.line.fix}
                      </Link>
                    ) : null}
                    <ActionButton
                      action={removeChannelAction.bind(null, channel.id)}
                      confirm={channel.platform === "line" ? t.line.removeConfirm(channel.name) : channel.platform === "threads" ? t.threads.removeConfirm(channel.name) : `確定要移除「${channel.name}」嗎？這個帳號的留言回覆、私訊名單與對話紀錄會一起刪除，無法復原。`}
                      className="btn btn-sm btn-danger"
                    >
                      移除
                    </ActionButton>
                  </>
                }
              >
                {channel.status === "connected" ? null : <p>{channel.status_detail ?? "連結中斷，請重新連結。"}</p>}
                {expiring.has(channel.id) ? <p className="text-alert">授權 {formatDateTime(expiring.get(channel.id))} 到期，請再連結一次。</p> : null}
                <p className="muted flex flex-wrap gap-x-4">
                  {channel.username ? <span>@{channel.username}</span> : null}
                  <span>{formatDateTime(channel.created_at)} 加入</span>
                </p>
              </ListItem>
            ))}
          </List>
        </div>
      ) : null}

      <section className="panel p-5">
        <h2 className="section-title">建立模擬帳號</h2>
        <p className="muted mt-1 mb-4 text-[0.9rem]">
          用來在「模擬測試」扮演粉絲，不會連到真實的平台，也不佔方案的額度。
        </p>
        <SimulatedChannelForm />
      </section>

      <p className="faint mt-4 text-[0.84rem]">
        {ctx.plan.name}{ctx.plan.channels === null ? "可連結的帳號數量不限。" : `每個平台可以連結 ${ctx.plan.channels} 個帳號。`}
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
