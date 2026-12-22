import Link from "next/link";
import { t } from "@/i18n/app";

/** 列表下方的上一頁、下一頁；只有一頁時不顯示 */
export function Pager({ page, pageCount, href }: { page: number; pageCount: number; href: (page: number) => string }) {
  if (pageCount <= 1) return null;
  const label = t.pager.page(page, pageCount);
  return (
    <nav aria-label={label} className="mt-4 flex items-center justify-between gap-3">
      {page > 1 ? (
        <Link href={href(Math.min(page - 1, pageCount))} className="btn btn-sm">
          {t.pager.prev}
        </Link>
      ) : (
        <span />
      )}
      <span className="muted text-[0.88rem]">{label}</span>
      {page < pageCount ? (
        <Link href={href(page + 1)} className="btn btn-sm">
          {t.pager.next}
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}

/** 頁碼超過最後一頁時（例如剛刪掉幾筆）要換到哪一頁；不用換時回傳 null */
export function pageInstead(page: number, total: number, perPage: number): number | null {
  const last = Math.max(1, Math.ceil(total / perPage));
  return page > last ? last : null;
}
