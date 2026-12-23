import Link from "next/link";
import { Suspense } from "react";
import { ContactEmail } from "@/components/legal-page";
import { LegalPage } from "@/components/site/legal-article";
import { BRAND } from "@/lib/brand";
import { CONFIRMATION_CODE_PATTERN } from "@/lib/meta/deletion";
import { adminDb } from "@/lib/db/client";
import { publicMetadata } from "@/lib/site";

export const metadata = publicMetadata({ path: "/data-deletion", title: "資料刪除說明", description: "怎麼刪除你留在聊熟的資料：參加活動的粉絲、使用後台的商家，以及用 Facebook 連結帳號的人。" });

const DATE_TIME = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei",
  year: "numeric",
  month: "long",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** 用確認碼查詢刪除請求的處理狀態。只顯示狀態與時間，不顯示任何帳號資料。 */
async function DeletionStatus({ searchParams }: { searchParams: PageProps<"/data-deletion">["searchParams"] }) {
  const raw = (await searchParams).code;
  const code = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!code) return null;
  if (!CONFIRMATION_CODE_PATTERN.test(code)) {
    return (
      <p role="alert" className="notice notice-error mt-4">
        確認碼格式不正確，請確認是否完整複製。
      </p>
    );
  }

  const { data } = await adminDb()
    .from("data_deletion_requests")
    .select("status, created_at, completed_at, channels_deleted")
    .eq("code", code)
    .maybeSingle();
  if (!data) {
    return (
      <p role="alert" className="notice notice-error mt-4">
        找不到這個確認碼的刪除請求。
      </p>
    );
  }
  return (
    <p role="status" className="notice notice-info mt-4">
      {data.status === "completed" && data.completed_at
        ? data.channels_deleted > 0
          ? `已完成刪除（${DATE_TIME.format(new Date(data.completed_at))}），共刪除 ${data.channels_deleted} 個連結的帳號。`
          : `已處理完成（${DATE_TIME.format(new Date(data.completed_at))}）。沒有找到這個 Facebook 帳號授權連結的帳號，所以沒有資料需要刪除。如果你認為還有資料留在本服務，請寫信給我們。`
        : `已在 ${DATE_TIME.format(new Date(data.created_at))} 收到請求，正在處理，通常幾分鐘內完成。`}
    </p>
  );
}

export default function DataDeletionPage(props: PageProps<"/data-deletion">) {
  return (
    <LegalPage title="資料刪除說明">
      <p>
        這一頁說明怎麼要求{BRAND.name}刪除你的資料。刪除後無法復原，加密的備份最多再保留 14 天。資料的使用方式詳見
        <Link href="/privacy">隱私權政策</Link>。
      </p>

      <h2>如果你是透過 Facebook 連結帳號的商家</h2>
      <p>你可以用以下任一種方式刪除：</p>
      <ol>
        <li>
          在 Facebook 的「設定和隱私 &gt; 設定 &gt; 應用程式和網站」找到{BRAND.name}，移除並要求刪除資料。我們收到 Facebook
          的通知後，會自動刪除你授權連結的所有帳號（包含之後由其他人重新授權的），連同存取權杖、粉絲名單、對話紀錄、留言活動與私訊規則。Facebook 會顯示一組確認碼，可以在本頁下方查詢處理狀態。
        </li>
        <li>登入{BRAND.name}後台，在「社群帳號」移除帳號。效果和上一種相同，只刪除你選的帳號。</li>
        <li>
          要刪除整個{BRAND.name}帳號（包含登入資料、活動與私訊流程），登入後台，在「設定」的「一般」最下面輸入密碼就能刪除。無法登入的話，請用註冊的 Email 寫信到 <ContactEmail />。
        </li>
      </ol>

      <h2>如果你是參加活動、留言或傳私訊的粉絲</h2>
      <p>
        參加活動時留過 Email 的話，到<Link href="/me">我的資料</Link>輸入那個 Email，就能自己查看與刪除。只傳過訊息的話，在 LINE、Instagram 或 Messenger
        的對話裡傳「我的資料」，會收到同樣的連結。
      </p>
      <p>
        也可以直接聯絡商家，或寫信到 <ContactEmail />，請附上商家的 Instagram 或粉專名稱，以及你的帳號名稱。我們會在確認後協助刪除，並回信告訴你結果。
      </p>

      <h2>查詢刪除進度</h2>
      <form method="get" className="mt-3 flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <label className="label" htmlFor="deletion-code">
            確認碼
          </label>
          <input
            id="deletion-code"
            name="code"
            className="field"
            autoComplete="off"
            spellCheck={false}
            maxLength={40}
            placeholder="Facebook 顯示的確認碼"
          />
        </div>
        <button type="submit" className="btn">
          查詢
        </button>
      </form>
      <Suspense fallback={<p className="faint mt-4">查詢中…</p>}>
        <DeletionStatus searchParams={props.searchParams} />
      </Suspense>
    </LegalPage>
  );
}
