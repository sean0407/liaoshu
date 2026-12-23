"use client";

import { t } from "@/i18n/app";

/** 連外框都壞掉時的最後一道畫面。這裡讀不到網站的樣式，所以寫在標籤上。 */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="zh-Hant-TW">
      <body style={{ margin: 0, minHeight: "100dvh", display: "grid", placeItems: "center", background: "#f3f7ee", color: "#1c2b21", fontFamily: "'PingFang TC', 'Noto Sans TC', 'Microsoft JhengHei', system-ui, sans-serif" }}>
        <main style={{ padding: 24, maxWidth: 420, textAlign: "center", lineHeight: 1.6 }}>
          <h1 style={{ fontSize: 24 }}>{t.failure.title}</h1>
          <p>{t.failure.body}</p>
          <button type="button" onClick={() => retry()} style={{ minHeight: 48, padding: "0 24px", border: 0, borderRadius: 10, background: "#1f7a4d", color: "#fff", font: "inherit", fontWeight: 600, cursor: "pointer" }}>
            {t.failure.retry}
          </button>
          <p style={{ marginTop: 20, fontSize: 14 }}>
            {/* 整個畫面都出錯時，換頁的程式也可能壞了，用一般連結重新載入 */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/help/contact" style={{ color: "#1c2b21" }}>
              {t.help.contact}
            </a>
          </p>
        </main>
      </body>
    </html>
  );
}
