"use client";

import { DEFAULT_REPLY, promisesDm } from "@/lib/reply-promise";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import { deleteCampaignAction, saveCampaignAction, setCampaignStatusAction, type CampaignInput } from "@/app/actions/campaigns";
import { fillVariables } from "@/lib/flow/runner";
import type { FlowDefinition } from "@/lib/flow/types";
import type { PageLocale } from "@/lib/pages/types";
import { fanText } from "@/i18n/fan";
import { platformLabel } from "./page";
import { PostPicker } from "./post-picker";
import { BubbleText } from "./chat-edit";
import { Slot } from "./slot";
import { TagInput } from "./tag-input";

// 留言回覆編輯器：一段對話就是編輯器。有人留言、公開回覆、私訊，都在粉絲會看到的位置直接改。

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
  contains_any: "含有任一個字",
  contains_all: "每個字都有",
  exact: "剛好只留這個字",
  any: "留什麼都可以",
};

/** ISO 時間 ↔ datetime-local 欄位用的本地時間字串 */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const fromLocalInput = (value: string): string | null => (value ? new Date(value).toISOString() : null);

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

  /** 沒取名字就用條件當名字，之後在清單裡認得出來 */
  const autoName = draft.matchMode === "any" ? "任何留言" : draft.keywords.length > 0 ? `留言「${draft.keywords[0]}」` : "留言回覆";
  const reply = (index: number, value: string) => set("publicReplies", draft.publicReplies.map((r, i) => (i === index ? value : r)));
  const defaultReply = draft.pageId || draft.flowId ? DEFAULT_REPLY.withDm : DEFAULT_REPLY.withoutDm;

  const toInput = (): CampaignInput => ({
    id: draft.id ?? created.current,
    channelId: draft.channelId,
    name: draft.name.trim() || autoName,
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
    if (!draft.id || !window.confirm(`確定要刪除「${draft.name.trim() || autoName}」嗎？這組回覆的次數紀錄會一起刪除，無法復原。`)) return;
    startTransition(async () => {
      const result = await deleteCampaignAction(draft.id!);
      if (result.error) setFeedback({ tone: "error", text: result.error });
      else router.push("/app/campaigns");
    });
  };

  const sampleUser = { username: "amy_lin", display_name: null };
  const accountName = (c: EditorChannel) => `${c.name}（${platformLabel(c.platform)}${c.mode === "simulated" ? "・模擬" : ""}）`;

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,30rem)_minmax(0,1fr)] lg:gap-12">
      <div className="min-w-0">
        <p className="sentence-sm">
          在
          <Slot
            label="社群帳號"
            value={draft.channelId}
            text={channel ? channel.name : "選一個帳號"}
            options={channels.map((c) => ({ value: c.id, label: accountName(c) }))}
            onPick={(value) => {
              if (value === draft.channelId) return;
              set("channelId", value);
              // 貼文 ID 是那個帳號的，換帳號就對不上了
              setPostIdsText("");
            }}
          />
          的
          <Slot
            label="哪些貼文"
            value={draft.postScope}
            text={draft.postScope === "all" ? "全部貼文" : "指定貼文"}
            options={[
              { value: "all", label: "全部貼文" },
              { value: "specific", label: "指定貼文" },
            ]}
            onPick={(value) => set("postScope", value as CampaignDraft["postScope"])}
          />
          留言，
          <Slot
            label="觸發條件"
            value={draft.matchMode}
            text={MATCH_LABEL[draft.matchMode]}
            options={(Object.keys(MATCH_LABEL) as CampaignDraft["matchMode"][]).map((mode) => ({ value: mode, label: MATCH_LABEL[mode] }))}
            onPick={(value) => set("matchMode", value as CampaignDraft["matchMode"])}
          />
          就回。
        </p>
        {draft.postScope === "specific" ? (
          <div className="mt-4">
            <PostPicker channelId={draft.channelId} value={postIdsText} onChange={setPostIdsText} />
          </div>
        ) : null}

        <div className="chat-edit mt-5">
          <div className="chat-turn" data-from="fan">
            <p className="chat-note">粉絲留言</p>
            {draft.matchMode === "any" ? (
              <div className="bubble bubble-comment">看起來好棒！</div>
            ) : (
              <div className="bubble bubble-comment w-[85%]">
                <TagInput bare label="關鍵字" variant="keyword" value={draft.keywords} onChange={(v) => set("keywords", v)} placeholder="打關鍵字，例如 +1" />
              </div>
            )}
          </div>

          <div className="chat-turn">
            {draft.publicReplyEnabled ? (
              <>
                <p className="chat-note">公開回覆{draft.publicReplies.length > 1 ? `，${draft.publicReplies.length} 句隨機挑一句` : ""}</p>
                {draft.publicReplies.map((value, index) => (
                  <div key={index} className="flex w-full items-start justify-end gap-1">
                    {draft.publicReplies.length > 1 ? (
                      <button type="button" className="canvas-remove" aria-label={`移除公開回覆 ${index + 1}`} onClick={() => set("publicReplies", draft.publicReplies.filter((_, i) => i !== index))}>
                        ×
                      </button>
                    ) : null}
                    <BubbleText label={`公開回覆 ${index + 1}`} tone="comment" names max={300} value={value} placeholder={defaultReply} onChange={(v) => reply(index, v)} />
                  </div>
                ))}
                <div className="flex flex-wrap justify-end gap-x-1">
                  {draft.publicReplies.length < 10 ? (
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => set("publicReplies", [...draft.publicReplies, ""])}>
                      ＋ 換句話說
                    </button>
                  ) : null}
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => set("publicReplyEnabled", false)}>
                    不公開回覆
                  </button>
                </div>
              </>
            ) : (
              <button
                type="button"
                className="chat-empty"
                onClick={() => setDraft((d) => ({ ...d, publicReplyEnabled: true, publicReplies: d.publicReplies.length > 0 ? d.publicReplies : [defaultReply] }))}
              >
                ＋ 公開回覆這則留言
              </button>
            )}
          </div>

          <div className="chat-turn">
            <div className="flex max-w-full flex-wrap items-center justify-end gap-2">
              <span className="chat-note">私訊</span>
              <span className="canvas-chip">
                <Slot
                  label="私訊送什麼"
                  value={draft.pageId ?? draft.flowId ?? ""}
                  text={page ? page.title : flow ? flow.name : "不送私訊"}
                  options={[
                    ...pages.map((p) => ({ value: p.id, label: `活動：${p.title}${p.open ? "" : "（沒有上線）"}` })),
                    ...flows.map((f) => ({ value: f.id, label: `流程：${f.name}` })),
                    { value: "", label: "不送私訊" },
                  ]}
                  onPick={(value) => sendDm({ pageId: pages.some((p) => p.id === value) ? value : null, flowId: flows.some((f) => f.id === value) ? value : null })}
                />
              </span>
            </div>
            {page ? (
              <>
                <BubbleText label="私訊文字" names max={500} value={draft.dmText} placeholder={dmDefault} onChange={(v) => set("dmText", v)} />
                <Link href={`/app/pages/${page.id}`} className="bubble-button !w-[85%]" title="編輯這個活動">
                  {fanText(page.locale).dm.button}
                </Link>
              </>
            ) : null}
            {flow && firstMessage ? (
              <>
                <div className="bubble bubble-out">{fillVariables(firstMessage.text, sampleUser) || firstMessage.text}</div>
                {[...firstMessage.buttons, ...firstMessage.chips].map((title, i) => (
                  <span key={i} className="bubble-button !w-[85%]">
                    {title}
                  </span>
                ))}
              </>
            ) : null}
            {flow ? (
              <Link href={`/app/flows/${flow.id}`} className="py-2 font-medium text-jade-deep underline underline-offset-2">
                {firstMessage ? "編輯這個流程" : "這個流程還沒有第一則訊息，去寫"}
              </Link>
            ) : null}
            {!page && !flow && (pages.length === 0 || flows.length === 0) ? (
              <p className="flex flex-wrap justify-end gap-x-4">
                {pages.length === 0 ? (
                  <Link href="/app/pages/new" className="py-2 font-medium text-jade-deep underline underline-offset-2">
                    先做一個活動來送
                  </Link>
                ) : null}
                {flows.length === 0 ? (
                  <Link href="/app/flows" className="py-2 font-medium text-jade-deep underline underline-offset-2">
                    先寫一段私訊流程
                  </Link>
                ) : null}
              </p>
            ) : null}
          </div>
          {flow ? <p className="chat-note">平台規定留言後只能先送一則私訊，粉絲點按鈕或回話才會接下去。</p> : null}
          {falsePromise ? <p className="notice notice-warn">公開回覆說已經私訊了，但這裡沒有設定私訊，粉絲會收不到。選一個要送的，或改掉那句回覆。</p> : null}
          {page && !page.open ? <p className="notice notice-warn">這個活動沒有上線或已經截止。活動沒開的時候，留言不會回覆。</p> : null}
        </div>
      </div>

      <div className="min-w-0 max-w-md space-y-5 lg:pt-2">
        <div>
          <label className="label" htmlFor="campaign-name">
            名稱（只有你看得到）
          </label>
          <input id="campaign-name" className="field" value={draft.name} maxLength={120} placeholder={autoName} onChange={(e) => set("name", e.target.value)} />
        </div>
        <details className="more">
          <summary>更多條件</summary>
          <div className="mt-4 space-y-4">
            <TagInput label="有這些字就不回" value={draft.excludeKeywords} onChange={(v) => set("excludeKeywords", v)} placeholder="例如 取消" />
            <div>
              <label className="label" htmlFor="min-mentions">
                至少標註幾位朋友
              </label>
              <select id="min-mentions" className="field max-w-[12rem]" value={draft.minMentions} onChange={(e) => set("minMentions", Number(e.target.value))}>
                {[0, 1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? "不限制" : `${n} 位`}
                  </option>
                ))}
              </select>
              {draft.minMentions > 0 ? <p className="hint">Facebook 不允許把「標註朋友」當成抽獎的參加條件，Instagram 也不允許鼓勵大家標註沒有出現在照片裡的人。</p> : null}
            </div>
            <label className="flex items-start gap-2 py-2">
              <input type="checkbox" className="mt-1" checked={draft.oncePerUser} onChange={(e) => set("oncePerUser", e.target.checked)} />
              <span>同一個人在同一篇貼文只回一次</span>
            </label>
            {draft.oncePerUser ? null : <p className="hint">同一個人每留一則言，都會再收到一次回覆。</p>}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="min-w-0">
                <label className="label" htmlFor="starts-at">
                  開始時間（可不填）
                </label>
                <input id="starts-at" type="datetime-local" className="field" value={toLocalInput(draft.startsAt)} onChange={(e) => set("startsAt", fromLocalInput(e.target.value))} />
              </div>
              <div className="min-w-0">
                <label className="label" htmlFor="ends-at">
                  結束時間（可不填）
                </label>
                <input id="ends-at" type="datetime-local" className="field" value={toLocalInput(draft.endsAt)} onChange={(e) => set("endsAt", fromLocalInput(e.target.value))} />
              </div>
            </div>
            {draft.id ? (
              <button type="button" className="btn btn-ghost btn-sm btn-danger" disabled={pending} onClick={remove}>
                刪除這組回覆
              </button>
            ) : null}
          </div>
        </details>
        {typeof hits === "number" ? (
          <p className="muted">
            已經回覆 <strong className="text-ink">{hits.toLocaleString("zh-TW")}</strong> 則留言。
          </p>
        ) : null}
        {draft.status === "active" ? (
          <Link href="/app/simulator" className="inline-block py-2 font-medium text-jade-deep underline underline-offset-2">
            扮演粉絲留言試試看
          </Link>
        ) : null}
      </div>

      <div className="save-bar !mt-0 lg:col-span-2">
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
    </div>
  );
}
