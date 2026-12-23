import type { ReactNode } from "react";

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <h1 className="page-title">{title}</h1>
        {description ? <p className="muted mt-1 max-w-2xl text-[0.93rem]">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

/** 資料載入中的佔位畫面 */
export function PageSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="載入中">
      <div className="skeleton mb-2 h-8 w-48" />
      <div className="skeleton mb-8 h-4 w-80 max-w-full" />
      <div className="space-y-3">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="skeleton h-14 w-full" />
        ))}
      </div>
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="panel px-6 py-10 text-center">
      <p className="section-title">{title}</p>
      {children ? <p className="muted mx-auto mt-1 max-w-md text-[0.93rem]">{children}</p> : null}
      {action ? <div className="mt-4 flex justify-center gap-2">{action}</div> : null}
    </div>
  );
}

const PLATFORM_LABEL: Record<string, string> = { instagram: "Instagram", facebook: "Facebook 粉專", line: "LINE", threads: "Threads" };

export function platformLabel(platform: string): string {
  return PLATFORM_LABEL[platform] ?? platform;
}

export function ChannelName({ channel }: { channel: { name: string; platform: string; mode: string; username?: string | null } }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <span className="font-medium">{channel.name}</span>
      <span className="faint text-[0.82rem]">
        {platformLabel(channel.platform)}
        {channel.mode === "simulated" ? "（模擬）" : ""}
      </span>
    </span>
  );
}

const DATE_TIME = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function formatDateTime(iso: string | null | undefined): string {
  // 日期和時間中間的空白，伺服器和各家瀏覽器用的字元不同，統一後兩邊畫出來才會一樣
  return iso ? DATE_TIME.format(new Date(iso)).replace(/\s+/g, " ") : "—";
}
