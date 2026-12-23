import type { Metadata } from "next";
import { signOutAction } from "@/app/actions/auth";
import { LEGAL } from "@/lib/brand";

export const metadata: Metadata = { title: "帳號已停用", robots: { index: false } };

export default function SuspendedPage() {
  return (
    <main className="mx-auto w-full max-w-md px-5 py-16">
      <h1 className="page-title">這個帳號已經停用</h1>
      <p className="mt-3">
        我們收到檢舉，或發現這個帳號不符合使用條款，所以先停用。活動頁、自動回覆與發消息都已經停止，資料還保留著。
      </p>
      <p className="mt-3 [overflow-wrap:anywhere]">
        {LEGAL.contactEmail ? (
          <>
            如果你認為是誤會，或要刪除帳號，請寫信到 <a className="underline underline-offset-2" href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a>，附上登入的 Email。
          </>
        ) : (
          "如果你認為是誤會，或要刪除帳號，請聯絡我們，附上登入的 Email。"
        )}
      </p>
      <form action={signOutAction} className="mt-6">
        <button type="submit" className="btn">
          登出
        </button>
      </form>
    </main>
  );
}
