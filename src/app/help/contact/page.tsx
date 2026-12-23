import Link from "next/link";
import { ContactEmail } from "@/components/legal-page";
import { Article } from "@/components/site/article";
import { publicMetadata } from "@/lib/site";

export const metadata = publicMetadata({
  path: "/help/contact",
  title: "聯絡客服",
  description: "使用聊熟遇到問題，可以寫信給客服。信裡附上哪些資訊，我們能更快找到原因。",
  image: "help",
});

export default function ContactPage() {
  return (
    <Article
      back={{ href: "/help", label: "說明中心" }}
      title="聯絡客服"
      lead={
        <>
          寫信到 <ContactEmail />，我們會用 Email 回覆你。
        </>
      }
    >
      <h2>信裡附上這些，會比較快</h2>
      <ul>
        <li>你登入用的 Email。</li>
        <li>在哪一頁、按了什麼、看到什麼。有截圖更好。</li>
        <li>畫面上有錯誤代碼的話，把代碼一起貼上。</li>
      </ul>
      <p>請不要在信裡寫密碼，也不要附上 LINE 的 Channel secret。我們不會跟你要這些。</p>
      <h2>你是參加活動的粉絲？</h2>
      <p>
        禮物、獎品或活動內容，請直接問主辦單位。要查看或刪除自己的資料，請看<Link href="/help/for-fans">這份說明</Link>。
      </p>
    </Article>
  );
}
