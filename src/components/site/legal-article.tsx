import type { ReactNode } from "react";
import { LEGAL, LEGAL_READY } from "@/lib/brand";
import { SiteShell } from "./shell";

/** 隱私權政策、服務條款、資料刪除說明共用的外框 */
export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <SiteShell>
      <div className="mx-auto w-full max-w-3xl px-5 py-10 md:py-16">
        {LEGAL_READY ? null : (
          <p className="notice notice-warn mb-6">
            草稿：營運者名稱、聯絡 Email、資料存放地區或寄信服務商還沒填，正式上線前請在 <code>src/lib/brand.ts</code>{" "}
            補上，並請法律專業人士審閱內容。
          </p>
        )}
        <h1 className="h-display text-[2rem] md:text-[2.6rem]">{title}</h1>
        <p className="faint mt-1 text-[0.88rem]">生效日：{LEGAL.effectiveDate}</p>
        <div className="legal mt-6">{children}</div>
      </div>
    </SiteShell>
  );
}
