"use client";

import { DEFAULT_REPLY, promisesDm } from "@/lib/reply-promise";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { deleteCampaignAction, saveCampaignAction, setCampaignStatusAction, type CampaignInput } from "@/app/actions/campaigns";
import { fillVariables } from "@/lib/flow/runner";
import type { FlowDefinition } from "@/lib/flow/types";
import type { PageLocale } from "@/lib/pages/types";
import { fanText } from "@/i18n/fan";
import { platformLabel } from "./page";
import { PostPicker } from "./post-picker";
import { TagInput } from "./tag-input";

// 留言回覆編輯器：左邊照「有人留言 → 公開回覆 → 私訊」的順序設定，右邊即時預覽粉絲會看到的對話。

export type EditorChannel = { id: string; name: string; platform: string; mode: string };
export type EditorPage = { id: string; title: string; locale: PageLocale; open: boolean };
export type EditorFlow = { id: string; name: string; definition: FlowDefinition };

export type CampaignDraft = {
  id: string | null;
  status: string;
  channelId: string;
  name: string;
  postScope: "all" | "specific";
  postIds: string[];
  matchMode: "any" | "contains_any" | "contains_all" | "exact";
  keywords: string[];
  excludeKeywords: string[];
  minMentions: number;
  publicReplyEnabled: boolean;
  publicReplies: string[];
  flowId: string | null;
  pageId: string | null;
  dmText: string;
  oncePerUser: boolean;
  startsAt: string | null;
  endsAt: string | null;
};

const MATCH_LABEL: Record<CampaignDraft["matchMode"], string> = {
  contains_any: "留言包含任一個關鍵字",
  contains_all: "留言包含全部關鍵字",
  exact: "留言和關鍵字完全相同",
  any: "任何留言都觸發",
};

/** ISO 時間 ↔ datetime-local 欄位用的本地時間字串 */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const fromLocalInput = (value: string): string | null => (value ? new Date(value).toISOString() : null);

function Step({ index, title, last, children }: { index: number; title: string; last?: boolean; children: ReactNode }) {
  return (
    <section className="relative pl-11">
      {!last ? <span className="bg-line absolute top-9 bottom-0 left-[0.95rem] w-px" aria-hidden="true" /> : null}
      <span className="bg-ink absolute top-0 left-0 flex h-8 w-8 items-center justify-center rounded-full text-[0.9rem] font-medium text-white" aria-hidden="true">
        {index}
      </span>
      <h2 className="section-title pt-1">{title}</h2>
      <div className="space-y-4 pt-3 pb-8">{children}</div>
    </section>
  );
}

export function CampaignEditor({
  initial,
  channels,
  pages,
  flows,
  hits,
  notice,
}: {
  initial: CampaignDraft;
  channels: EditorChannel[];
  pages: EditorPage[];
  flows: EditorFlow[];
  hits?: number;
  /** 剛建立完、換到編輯頁時要說的話 */
  notice?: string;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState(initial);
  const [postIdsText, setPostIdsText] = useState(initial.postIds.join("\n"));
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{ tone: "info" | "error"; text: string } | null>(notice ? { tone: "info", text: notice } : null);
  // 切到別頁後 Next.js 會保留這一頁的狀態。新活動存好後要還原，下次「建立留言回覆」才不會改到剛剛那個。
  const created = useRef<string | null>(null);
  const restore = useEffectEvent(() => {
    if (!created.current) return;
    created.current = null;
    setDraft(initial);
    setPostIdsText(initial.postIds.join("\n"));
    setFeedback(null);
  });
  // 只在離開這一頁時還原。儲存後伺服器會送來新的 initial，那時還原會把剛填的字清掉
  useLayoutEffect(() => () => restore(), []);
  const set = <K extends keyof CampaignDraft>(key: K, value: CampaignDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  // 換成送或不送私訊時，還沒改過的預設回覆一起換，才不會說已經私訊了卻沒有送
  const sendDm = (dm: Pick<CampaignDraft, "pageId" | "flowId">) =>
    setDraft((d) => {
      const [from, to] = dm.pageId || dm.flowId ? [DEFAULT_REPLY.withoutDm, DEFAULT_REPLY.withDm] : [DEFAULT_REPLY.withDm, DEFAULT_REPLY.withoutDm];
      return { ...d, ...dm, publicReplies: d.publicReplies.map((reply) => (reply === from ? to : reply)) };
    });
  const falsePromise = draft.publicReplyEnabled && !draft.pageId && !draft.flowId && draft.publicReplies.some(promisesDm);

  const channel = channels.find((c) => c.id === draft.channelId);
  const flow = flows.find((f) => f.id === draft.flowId);
  const page = pages.find((p) => p.id === draft.pageId);
  const dmDefault = page ? fanText(page.locale).dm.body(page.title) : "";
  const firstMessage = useMemo(() => {
    if (page) return { text: draft.dmText.trim() || dmDefault, buttons: [fanText(page.locale).dm.button], chips: [] };
    if (!flow) return null;
    const start = flow.definition.nodes.find((n) => n.id === flow.definition.start);
    if (!start) return null;
    if (start.type === "message") return { text: start.text, buttons: start.buttons.map((b) => b.title), chips: start.quickReplies.map((q) => q.title) };
    if (start.type === "collect") return { text: start.prompt, buttons: [], chips: [] };
    return null;
  }, [flow, page, draft.dmText, dmDefault]);

  const toInput = (): CampaignInput => ({
    id: draft.id ?? created.current,
    channelId: draft.channelId,
    name: draft.name,
    postScope: draft.postScope,
    postIds: postIdsText.split(/[\n,]/).map((s) => s.trim()).filter(Boolean),
    matchMode: draft.matchMode,
    keywords: draft.keywords,
    excludeKeywords: draft.excludeKeywords,
    minMentions: draft.minMentions,
    publicReplyEnabled: draft.publicReplyEnabled,
    publicReplies: draft.publicReplies.map((r) => r.trim()).filter(Boolean),
    flowId: draft.flowId,
    pageId: draft.pageId,
    dmText: draft.dmText,
    oncePerUser: draft.oncePerUser,
    startsAt: draft.startsAt,
    endsAt: draft.endsAt,
  });

  const save = (thenActivate = false) => {
    setFeedback(null);
    startTransition(async () => {
      const saved = await saveCampaignAction(toInput());
      if (!saved.ok || !saved.id) {
        setFeedback({ tone: "error", text: saved.error ?? "無法儲存。" });
        return;
      }
      if (!draft.id) created.current = saved.id;
      let status = draft.status;
      let text = "已儲存。";
      if (thenActivate) {
        const activated = await setCampaignStatusAction(saved.id, "active");
        if (activated.error) {
          setFeedback({ tone: "error", text: `已儲存，但還不能啟用：${activated.error}` });
          // 留在原頁：換頁會讓這句原因跟著消失。
          setDraft((d) => ({ ...d, id: saved.id! }));
          if (draft.id) router.refresh();
          return;
        }
        status = "active";
        text = "已儲存並啟用。";
      }
      setDraft((d) => ({ ...d, id: saved.id!, status }));
      setFeedback({ tone: "info", text });
      // 在「建立」這一頁存好的，換到它自己的編輯頁
      if (created.current) router.replace(`/app/campaigns/${saved.id}?saved=${status}`);
      else router.refresh();
    });
  };

  const pause = () => {
    if (!draft.id) return;
    setFeedback(null);
    startTransition(async () => {
      const result = await setCampaignStatusAction(draft.id!, "paused");
      if (result.error) setFeedback({ tone: "error", text: result.error });
      else {
        set("status", "paused");
        setFeedback({ tone: "info", text: "已暫停，新的留言不會再回覆。" });
        router.refresh();
      }
    });
  };

  const remove = () => {
    if (!draft.id || !window.confirm(`確定要刪除「${draft.name}」嗎？這組回覆的次數紀錄會一起刪除，無法復原。`)) return;
    startTransition(async () => {
      const result = await deleteCampaignAction(draft.id!);
      if (result.error) setFeedback({ tone: "error", text: result.error });
      else router.push("/app/campaigns");
    });
  };

  const sampleKeyword = draft.matchMode === "any" ? null : (draft.keywords[0] ?? null);
  const sampleReply = draft.publicReplies.find((r) => r.trim()) ?? null;
  const sampleUser = { username: "amy_lin", display_name: null };

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0">
        <div className="mb-7 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="campaign-name">
              名稱（只有你看得到）
            </label>
            <input
              id="campaign-name"
              className="field"
              value={draft.name}
              maxLength={120}
              placeholder="例如：雙 12 團購 +1"
              onChange={(e) => set("name", e.target.value)}
            />
          </div>
          <div>
            <label className="label" htmlFor="campaign-channel">
              社群帳號
            </label>
            <select id="campaign-channel" className="field" value={draft.channelId} onChange={(e) => {
                set("channelId", e.target.value);
                // 貼文 ID 是那個帳號的，換帳號就對不上了
                setPostIdsText("");
              }}>
              {channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}（{platformLabel(c.platform)}
                  {c.mode === "simulated" ? "・模擬" : ""}）
                </option>
              ))}
            </select>
          </div>
        </div>

        <Step index={1} title="有人在貼文留言">
          <fieldset>
            <legend className="label">哪些貼文</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              {(["all", "specific"] as const).map((scope) => (
                <label key={scope} className="flex items-center gap-2">
                  <input type="radio" name="post-scope" checked={draft.postScope === scope} onChange={() => set("postScope", scope)} />
                  {scope === "all" ? "這個帳號的全部貼文" : "指定貼文"}
                </label>
              ))}
            </div>
          </fieldset>
          {draft.postScope === "specific" ? (
            <PostPicker channelId={draft.channelId} value={postIdsText} onChange={setPostIdsText} />
          ) : null}

          <div>
            <label className="label" htmlFor="match-mode">
              觸發條件
            </label>
            <select
              id="match-mode"
              className="field"
              value={draft.matchMode}
              onChange={(e) => set("matchMode", e.target.value as CampaignDraft["matchMode"])}
            >
              {(Object.keys(MATCH_LABEL) as CampaignDraft["matchMode"][]).map((mode) => (
                <option key={mode} value={mode}>
                  {MATCH_LABEL[mode]}
                </option>
              ))}
            </select>
          </div>
          {draft.matchMode !== "any" ? (
            <TagInput
              label="關鍵字"
              variant="keyword"
              value={draft.keywords}
              onChange={(v) => set("keywords", v)}
              placeholder="輸入後按 Enter，例如 +1"
              hint="不分大小寫與全形半形，「＋１」「+1」視為相同。"
            />
          ) : null}

          <details className="disclosure">
            <summary>進階條件</summary>
            <div className="space-y-4 pt-1">
              <TagInput
                label="排除關鍵字"
                value={draft.excludeKeywords}
                onChange={(v) => set("excludeKeywords", v)}
                placeholder="留言含有這些字就不觸發，例如 取消"
              />
              <div>
                <label className="label" htmlFor="min-mentions">
                  至少標註幾位朋友
                </label>
                <select
                  id="min-mentions"
                  className="field max-w-[12rem]"
                  value={draft.minMentions}
                  onChange={(e) => set("minMentions", Number(e.target.value))}
                >
                  {[0, 1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n === 0 ? "不限制" : `${n} 位`}
                    </option>
                  ))}
                </select>
                {draft.minMentions > 0 ? <p className="hint">Facebook 不允許把「標註朋友」當成抽獎的參加條件，Instagram 也不允許鼓勵大家標註沒有出現在照片裡的人。</p> : null}
              </div>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={draft.oncePerUser} onChange={(e) => set("oncePerUser", e.target.checked)} />
                <span>
                  同一個人在同一篇貼文只觸發一次
                  <span className="muted block text-[0.84rem]">關掉後，同一個人每留一則言都會再收到一次回覆。</span>
                </span>
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="min-w-0">
                  <label className="label" htmlFor="starts-at">
                    開始時間
                  </label>
                  <input
                    id="starts-at"
                    type="datetime-local"
                    className="field"
                    value={toLocalInput(draft.startsAt)}
                    onChange={(e) => set("startsAt", fromLocalInput(e.target.value))}
                  />
                </div>
                <div className="min-w-0">
                  <label className="label" htmlFor="ends-at">
                    結束時間
                  </label>
                  <input
                    id="ends-at"
                    type="datetime-local"
                    className="field"
                    value={toLocalInput(draft.endsAt)}
                    onChange={(e) => set("endsAt", fromLocalInput(e.target.value))}
                  />
                </div>
              </div>
              <p className="hint">時間留空代表啟用後一直有效。</p>
            </div>
          </details>
        </Step>

        <Step index={2} title="公開回覆這則留言">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={draft.publicReplyEnabled} onChange={(e) => set("publicReplyEnabled", e.target.checked)} />
            在留言底下公開回覆
          </label>
          {draft.publicReplyEnabled ? (
            <div className="space-y-2">
              {draft.publicReplies.map((reply, index) => (
                <div key={index} className="flex items-start gap-2">
                  <label className="sr-only" htmlFor={`reply-${index}`}>
                    公開回覆 {index + 1}
                  </label>
                  <textarea
                    id={`reply-${index}`}
                    className="field"
                    rows={2}
                    maxLength={300}
                    value={reply}
                    placeholder={draft.pageId || draft.flowId ? `例如：${DEFAULT_REPLY.withDm}` : `例如：${DEFAULT_REPLY.withoutDm}`}
                    onChange={(e) => set("publicReplies", draft.publicReplies.map((r, i) => (i === index ? e.target.value : r)))}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    aria-label={`移除公開回覆 ${index + 1}`}
                    onClick={() => set("publicReplies", draft.publicReplies.filter((_, i) => i !== index))}
                  >
                    移除
                  </button>
                </div>
              ))}
              {draft.publicReplies.length < 10 ? (
                <button type="button" className="btn btn-sm" onClick={() => set("publicReplies", [...draft.publicReplies, ""])}>
                  新增一則回覆
                </button>
              ) : null}
              <p className="hint">
                多寫幾則，每次會隨機挑一則，看起來比較自然。可以用 {"{{name}}"} 帶入粉絲名稱。
              </p>
            </div>
          ) : null}
        </Step>

        <Step index={3} title="私訊給留言的人" last>
          <fieldset className="space-y-2">
            <legend className="sr-only">私訊內容</legend>
            <label className="flex items-start gap-2">
              <input
                type="radio"
                name="dm-kind"
                className="mt-1"
                checked={Boolean(draft.pageId)}
                disabled={pages.length === 0}
                onChange={() => sendDm({ pageId: (pages.find((p) => p.open) ?? pages[0]).id, flowId: null })}
              />
              <span>
                活動頁
                <span className="muted block text-[0.84rem]">粉絲點開、留下信箱後會進到粉絲名單，並和這個帳號接在一起。</span>
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="radio"
                name="dm-kind"
                className="mt-1"
                checked={Boolean(draft.flowId)}
                disabled={flows.length === 0}
                onChange={() => sendDm({ flowId: flows[0].id, pageId: null })}
              />
              <span>
                私訊流程
                <span className="muted block text-[0.84rem]">在私訊裡用按鈕一步一步互動。</span>
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input type="radio" name="dm-kind" className="mt-1" checked={!draft.pageId && !draft.flowId} onChange={() => sendDm({ flowId: null, pageId: null })} />
              不送私訊
            </label>
          </fieldset>
          {falsePromise ? <p className="notice notice-warn">第 2 步的回覆說已經私訊了，但這裡沒有設定私訊，粉絲會收不到。選一種私訊，或改掉那句回覆。</p> : null}
          {pages.length === 0 || flows.length === 0 ? (
            <p className="hint">
              {pages.length === 0 ? (
                <Link href="/app/pages/new" className="font-medium text-jade-deep underline underline-offset-2">
                  還沒有活動，先做一個
                </Link>
              ) : null}
              {pages.length === 0 && flows.length === 0 ? "　" : null}
              {flows.length === 0 ? (
                <Link href="/app/flows" className="font-medium text-jade-deep underline underline-offset-2">
                  還沒有私訊流程，先建立一個
                </Link>
              ) : null}
            </p>
          ) : null}

          {draft.pageId ? (
            <>
              <div>
                <label className="label" htmlFor="page">
                  哪個活動
                </label>
                <select id="page" className="field" value={draft.pageId} onChange={(e) => set("pageId", e.target.value)}>
                  {pages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                      {p.open ? "" : "（沒有上線）"}
                    </option>
                  ))}
                </select>
                {page && !page.open ? <p className="notice notice-warn mt-2">這個活動沒有上線或已經截止。活動沒開的時候，留言不會回覆。</p> : null}
                <p className="hint">
                  <Link href={`/app/pages/${draft.pageId}`} className="font-medium text-jade-deep underline underline-offset-2">
                    編輯這個活動
                  </Link>
                </p>
              </div>
              <div>
                <label className="label" htmlFor="dm-text">
                  私訊文字
                </label>
                <textarea id="dm-text" className="field" rows={3} maxLength={500} value={draft.dmText} placeholder={dmDefault} onChange={(e) => set("dmText", e.target.value)} />
                <p className="hint">留空就用上面的預設文字。活動的連結會自動附在後面。</p>
              </div>
            </>
          ) : null}

          {draft.flowId ? (
            <div>
              <label className="label" htmlFor="flow">
                哪個流程
              </label>
              <select id="flow" className="field" value={draft.flowId} onChange={(e) => set("flowId", e.target.value)}>
                {flows.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
              <p className="hint">
                平台規定留言後只能先送一則私訊，粉絲點按鈕或回覆後才會繼續後面的步驟。
                {flow ? (
                  <>
                    {" "}
                    <Link href={`/app/flows/${flow.id}`} className="font-medium text-jade-deep underline underline-offset-2">
                      編輯這個流程
                    </Link>
                  </>
                ) : null}
              </p>
            </div>
          ) : null}
        </Step>

        <div className="save-bar !justify-start">
          {feedback ? (
            <p role={feedback.tone === "error" ? "alert" : "status"} className={`notice basis-full ${feedback.tone === "error" ? "notice-error" : "notice-info"}`}>
              {feedback.text}
            </p>
          ) : null}
          {draft.status === "active" ? (
            <>
              <button type="button" className="btn btn-primary" disabled={pending} onClick={() => save(false)}>
                {pending ? "處理中…" : "儲存變更"}
              </button>
              <button type="button" className="btn" disabled={pending} onClick={pause}>
                暫停
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-primary" disabled={pending} onClick={() => save(true)}>
                {pending ? "處理中…" : "儲存並啟用"}
              </button>
              <button type="button" className="btn" disabled={pending} onClick={() => save(false)}>
                只儲存，先不啟用
              </button>
            </>
          )}
        </div>
        {draft.id ? (
          <button type="button" className="btn btn-ghost btn-sm btn-danger mt-6" disabled={pending} onClick={remove}>
            刪除這組回覆
          </button>
        ) : null}
      </div>

      <aside className="lg:sticky lg:top-8 lg:self-start">
        <p className="label">粉絲會看到的樣子</p>
        <div className="panel space-y-3 p-4">
          <p className="faint text-[0.78rem]">
            {channel ? `${channel.name}・${platformLabel(channel.platform)}` : "尚未選擇帳號"}
            {draft.postScope === "specific" ? "・指定貼文" : "・全部貼文"}
          </p>
          <div className="flex flex-col items-start">
            <p className="faint mb-0.5 text-[0.76rem]">amy_lin 留言</p>
            <div className="bubble bubble-comment">
              {sampleKeyword ? (
                <>
                  <span className="keyword">{sampleKeyword}</span> 想要！
                </>
              ) : (
                "看起來好棒！"
              )}
            </div>
          </div>
          {draft.publicReplyEnabled && sampleReply ? (
            <div className="flex flex-col items-end">
              <p className="faint mb-0.5 text-[0.76rem]">公開回覆留言</p>
              <div className="bubble bubble-comment">{fillVariables(sampleReply, sampleUser) || sampleReply}</div>
            </div>
          ) : null}
          {firstMessage ? (
            <div className="flex flex-col items-end">
              <p className="faint mb-0.5 text-[0.76rem]">私訊</p>
              <div className="bubble bubble-out">{fillVariables(firstMessage.text, sampleUser) || firstMessage.text}</div>
              {firstMessage.buttons.length > 0 ? (
                <div className="mt-1.5 w-[min(85%,14rem)] space-y-1.5">
                  {firstMessage.buttons.map((title, i) => (
                    <span key={i} className="bubble-button">
                      {title}
                    </span>
                  ))}
                </div>
              ) : null}
              {firstMessage.chips.length > 0 ? (
                <div className="mt-1.5 flex flex-wrap justify-end gap-1.5">
                  {firstMessage.chips.map((title, i) => (
                    <span key={i} className="bubble-chip">
                      {title}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            <p className="muted text-[0.86rem]">{draft.flowId ? "這個流程還沒有第一則訊息。" : "沒有設定私訊。"}</p>
          )}
        </div>
        {typeof hits === "number" ? (
          <p className="muted mt-3 text-[0.88rem]">
            已經回覆 <strong className="text-ink">{hits.toLocaleString("zh-TW")}</strong> 則留言。
          </p>
        ) : null}
        <p className="muted mt-2 text-[0.84rem]">
          想看完整的互動，啟用後到
          <Link href="/app/simulator" className="font-medium text-jade-deep underline underline-offset-2">
            模擬測試
          </Link>
          扮演粉絲留言。
        </p>
      </aside>
    </div>
  );
}
