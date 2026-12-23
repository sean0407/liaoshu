import type { ReactNode } from "react";

/**
 * 後台所有清單共用的樣子：一筆一塊，名稱與狀態在上、說明在中間、按鈕在下（電腦上移到右邊）。
 * 手機不用左右捲動，文字也不會被擠成直排。
 */
export function List({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul aria-label={label} className="panel divide-line-soft divide-y">
      {children}
    </ul>
  );
}

export function ListItem({ title, status, children, actions }: { title: ReactNode; status?: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  return (
    <li className="px-4 py-4 sm:px-5">
      <div className={actions ? "flex flex-col gap-3 md:flex-row md:items-start md:justify-between md:gap-6" : undefined}>
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <div className="min-w-0 font-medium">{title}</div>
            {status}
          </div>
          {children ? <div className="mt-1 space-y-1 text-[0.9rem]">{children}</div> : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-start gap-2">{actions}</div> : null}
      </div>
    </li>
  );
}

/** 關鍵字：太多時只列前幾個 */
export function Keywords({ words, max = 6 }: { words: string[]; max?: number }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {words.slice(0, max).map((word) => (
        <span key={word} className="keyword">
          {word}
        </span>
      ))}
      {words.length > max ? <span className="muted">等 {words.length} 個</span> : null}
    </span>
  );
}
