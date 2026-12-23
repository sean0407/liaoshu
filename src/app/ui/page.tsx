import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { List, ListItem, Keywords } from "@/components/list";
import { EmptyState } from "@/components/page";
import { NO_INDEX } from "@/lib/site";

// 元件總覽：改樣式時一次看到全部狀態。只在開發時打得開，正式網站是 404。

export const metadata: Metadata = { title: "元件總覽", robots: NO_INDEX };

function Row({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="section-title mb-3">{title}</h2>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </section>
  );
}

const COLORS = ["paper", "surface", "ink", "ink-soft", "ink-faint", "line", "line-soft", "leaf", "leaf-soft", "ripe", "marker", "marker-tint", "jade", "jade-deep", "jade-tint", "alert", "alert-tint"];

export default function UiPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <main className="mx-auto w-full max-w-4xl space-y-10 px-5 py-10">
      <h1 className="page-title">元件總覽</h1>
      <Row title="顏色">
        {COLORS.map((name) => (
          <span key={name} className="text-[0.8rem]">
            <span className="border-line block h-12 w-20 rounded-xl border" style={{ background: `var(--color-${name})` }} />
            {name}
          </span>
        ))}
      </Row>
      <Row title="標題">
        <p className="h-display w-full text-[2.4rem]">把路過的人，聊成熟客</p>
        <p className="page-title w-full">頁面標題</p>
        <p className="w-full">內文 <span className="muted">次要文字</span> <span className="faint">更次要</span></p>
      </Row>
      <Row title="按鈕">
        {["btn btn-primary", "btn", "btn btn-ghost", "btn btn-danger", "btn btn-sm", "btn btn-primary btn-lg"].map((style) => (
          <button key={style} type="button" className={style}>
            儲存並上線
          </button>
        ))}
        <button type="button" className="btn btn-primary" disabled>
          處理中…
        </button>
        <button type="button" className="btn" disabled>
          不能按
        </button>
        <button type="button" className="btn btn-ghost btn-icon" aria-label="移除">
          ×
        </button>
        <button type="button" className="chip-button">
          我教手沖咖啡，想讓粉絲測驗
        </button>
      </Row>
      <div className="bg-leaf on-leaf text-cream flex flex-wrap gap-3 rounded-3xl p-5">
        <button type="button" className="btn btn-primary">免費註冊</button>
        <button type="button" className="btn btn-ghost">登入</button>
      </div>
      <Row title="切換">
        <nav className="tabs !m-0" aria-label="示範分頁">
          <a href="#a" aria-current="page" className="tab">留言回覆</a>
          <a href="#b" className="tab">私訊與 AI</a>
          <a href="#c" className="tab">私訊流程</a>
        </nav>
        <a href="#d" aria-current="true" className="pill">等你回覆</a>
        <a href="#e" className="pill">全部對話</a>
        <div className="segment w-56" role="group" aria-label="示範切換">
          <button type="button" aria-pressed="true">改</button>
          <button type="button" aria-pressed="false">玩</button>
        </div>
      </Row>
      <Row title="欄位">
        <div className="grid w-full gap-4 sm:grid-cols-2">
          <label><span className="label">名稱</span><input className="field" placeholder="例如：加一送連結" /></label>
          <label><span className="label">已填寫</span><input className="field" defaultValue="秋冬保養" /></label>
          <label><span className="label">選一個</span><select className="field"><option>只用 Email</option></select></label>
          <label><span className="label">多行</span><textarea className="field" rows={2} defaultValue="嗨！" /></label>
          <label className="flex items-center gap-2"><input type="checkbox" defaultChecked />給搜尋引擎收錄</label>
        </div>
      </Row>
      <Row title="狀態">
        <span className="status status-on">上線中</span>
        <span className="status">草稿</span>
        <span className="status status-warn">等待中</span>
        <span className="status status-ripe">熟了</span>
        <span className="status status-alert">沒送成功</span>
        <span className="tag">果酸</span>
        <Keywords words={["+1", "想要"]} />
      </Row>
      <div className="space-y-3">
        <p className="notice notice-info">已儲存。</p>
        <p className="notice notice-warn">還有 2 個地方沒填。</p>
        <p className="notice notice-error">沒有存成功，請再試一次。</p>
      </div>
      <Row title="對話">
        <div className="panel w-full max-w-sm space-y-3 p-5">
          <div className="bubble bubble-in w-fit">請問還有名額嗎？</div>
          <div className="bubble bubble-out ml-auto w-fit">還有喔，幫你留一個！</div>
          <span className="bubble-button">立即查看</span>
          <span className="bubble-chip inline-block">我已追蹤</span>
        </div>
      </Row>
      <List label="示範清單">
        <ListItem title="測測你是哪一種咖啡人" status={<span className="status status-on">上線中</span>} actions={<button type="button" className="btn btn-sm">編輯</button>}>
          <p className="muted">128 位完成</p>
        </ListItem>
        <ListItem title="沖煮筆記" status={<span className="status">草稿</span>} />
      </List>
      <EmptyState title="還沒有活動" action={<button type="button" className="btn btn-primary">做一個活動</button>} />
      <div className="skeleton h-14" />
    </main>
  );
}
