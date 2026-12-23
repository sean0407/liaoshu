"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import {
  simCommentAction,
  simLoadAction,
  simMessageAction,
  simPostbackAction,
  simResetAction,
  simSetFollowerAction,
  type SimThread,
} from "@/app/actions/simulator";
import { SIM_POSTS, SIM_USERS, type SimUserId } from "@/lib/sim-users";
import type { ThreadButton, ThreadQuickReply } from "@/lib/thread";
import { t } from "@/i18n/app";
import { platformLabel } from "./page";
import { MessageBubble } from "./thread";

// 模擬測試：扮演顧客在貼文留言、傳私訊、點按鈕，看系統實際會怎麼回。
// 事件走的是和正式環境同一套處理流程，只是不會真的送出去。

export type SimChannelOption = { id: string; name: string; platform: string };

const EMPTY: SimThread = { contact: null, messages: [], note: null };

export function Simulator({ channels, initial }: { channels: SimChannelOption[]; initial?: string }) {
  const [channelId, setChannelId] = useState((channels.find((c) => c.id === initial) ?? channels[0]).id);
  const [userId, setUserId] = useState<SimUserId>(SIM_USERS[0].id);
  const [postId, setPostId] = useState(SIM_POSTS[0]);
  const [comment, setComment] = useState("");
  const [dm, setDm] = useState("");
  const [thread, setThread] = useState<SimThread>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const scroller = useRef<HTMLDivElement>(null);

  const channel = channels.find((c) => c.id === channelId) ?? channels[0];
  const threads = channel.platform === "threads";
  const user = SIM_USERS.find((u) => u.id === userId) ?? SIM_USERS[0];

  const run = useCallback((task: () => Promise<SimThread>) => {
    setError(null);
    startTransition(async () => {
      try {
        setThread(await task());
      } catch {
        setError("沒有送出，請重新整理頁面後再試一次。");
      }
    });
  }, []);

  // 換帳號或換顧客時，載入那一組的對話紀錄。
  useEffect(() => {
    let cancelled = false;
    simLoadAction(channelId, userId)
      .then((loaded) => {
        if (!cancelled) setThread(loaded);
      })
      .catch(() => {
        if (!cancelled) setError("無法載入對話紀錄，請重新整理頁面。");
      });
    return () => {
      cancelled = true;
    };
  }, [channelId, userId]);

  const switchTo = (nextChannel: string, nextUser: SimUserId) => {
    setThread(EMPTY);
    setError(null);
    setChannelId(nextChannel);
    setUserId(nextUser);
  };

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread.messages.length]);

  const sendComment = (event: FormEvent) => {
    event.preventDefault();
    const text = comment.trim();
    if (!text) return;
    setComment("");
    run(() => simCommentAction(channelId, userId, postId, text));
  };

  const sendDm = (event: FormEvent) => {
    event.preventDefault();
    const text = dm.trim();
    if (!text) return;
    setDm("");
    run(() => simMessageAction(channelId, userId, text));
  };

  const onButton = (button: ThreadButton) => {
    if (button.payload) run(() => simPostbackAction(channelId, userId, button.title, button.payload!));
  };
  const onQuickReply = (reply: ThreadQuickReply) => run(() => simMessageAction(channelId, userId, reply.title, reply.payload));

  const contact = thread.contact;
  const lastId = thread.messages.at(-1)?.id;

  return (
    <div className="grid gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <aside className="space-y-5">
        <div>
          <label className="label" htmlFor="sim-channel">
            模擬帳號
          </label>
          <select id="sim-channel" className="field" value={channelId} onChange={(e) => switchTo(e.target.value, userId)}>
            {channels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}（{platformLabel(c.platform)}）
              </option>
            ))}
          </select>
        </div>

        <fieldset>
          <legend className="label">扮演哪位顧客</legend>
          <div className="space-y-1">
            {SIM_USERS.map((u) => (
              <label key={u.id} className="flex items-center gap-2">
                <input type="radio" name="sim-user" checked={userId === u.id} onChange={() => switchTo(channelId, u.id)} />
                {u.name}
                {channel.platform === "line" || threads ? null : <span className="faint text-[0.84rem]">@{u.username}</span>}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="border-line-soft space-y-2 border-t pt-4 text-[0.9rem]">
          <p className="label">這位顧客目前的狀態</p>
          {threads ? null : channel.platform !== "facebook" ? (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={contact?.isFollower === true}
                disabled={pending}
                onChange={(e) => run(() => simSetFollowerAction(channelId, userId, e.target.checked))}
              />
              {channel.platform === "line" ? "已加這個帳號好友" : "已追蹤這個帳號"}
            </label>
          ) : (
            <p className="muted">Facebook 粉專沒有追蹤狀態可查，流程裡的「是否已追蹤」一律視為是。</p>
          )}
          <p>
            <span className="muted">標籤：</span>
            {contact && contact.tags.length > 0 ? (
              <span className="inline-flex flex-wrap gap-1 align-middle">
                {contact.tags.map((tag) => (
                  <span key={tag} className="tag">
                    {tag}
                  </span>
                ))}
              </span>
            ) : (
              <span className="faint">沒有</span>
            )}
          </p>
          <p>
            <span className="muted">Email：</span>
            {contact?.email ?? <span className="faint">還沒留</span>}
          </p>
          <p>
            <span className="muted">電話：</span>
            {contact?.phone ?? <span className="faint">還沒留</span>}
          </p>
          {contact?.needsHuman ? <p className="status status-alert">待真人回覆，自動回覆已暫停</p> : null}
          <button
            type="button"
            className="btn btn-sm mt-1"
            disabled={pending}
            onClick={() => {
              if (window.confirm(`要清除「${user.name}」在這個帳號的所有對話與資料，重新測試嗎？`)) run(() => simResetAction(channelId, userId));
            }}
          >
            清除紀錄重新測試
          </button>
        </div>

        {threads ? <p className="faint text-[0.84rem]">{t.threads.simulateHint}</p> : channel.platform === "line" ? null : <p className="faint text-[0.84rem]">
          只有
          <Link href="/app/campaigns" className="underline underline-offset-2">
            啟用中的留言回覆
          </Link>
          會被觸發。開啟「每人只觸發一次」時，同一位顧客在同一篇貼文再留言不會重複回覆，換貼文或清除紀錄可以再測。
        </p>}
      </aside>

      <section className="panel flex min-h-[32rem] flex-col">
        <div className="border-line-soft border-b px-4 py-3">
          <p className="font-medium">
            {user.name} 與 {channel.name}
          </p>
          {channel.platform === "line" || threads ? null : <p className="faint text-[0.82rem]">留言與私訊依時間排在同一串，方便看前後關係。</p>}
        </div>

        <div ref={scroller} className="max-h-[28rem] flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
          {thread.messages.length === 0 ? (
            <p className="muted py-10 text-center">
              還沒有任何互動。在下方用粉絲的身分{channel.platform === "line" ? "傳訊" : "留言"}{threads ? "，看看收件匣會出現什麼。" : "（例如你設定的關鍵字），看看會收到什麼。"}
            </p>
          ) : (
            thread.messages.map((message) => (
              <MessageBubble
                key={message.id}
                message={message.id === lastId ? message : { ...message, quickReplies: [] }}
                onButton={onButton}
                onQuickReply={onQuickReply}
                disabled={pending}
              />
            ))
          )}
        </div>

        {threads && contact && thread.messages.length > 0 ? (
          <p className="mx-4 mb-3">
            <Link href={`/app/inbox?c=${contact.id}`} className="font-medium underline underline-offset-2">
              {t.threads.toInbox}
            </Link>
          </p>
        ) : null}
        {contact?.draft ? (
          <div className="notice mx-4 mb-3 [overflow-wrap:anywhere]" role="status">
            <p className="font-medium">AI 擬好草稿，等你確認</p>
            <p className="mt-1 whitespace-pre-line">{contact.draft}</p>
            <p className="mt-1">
              <Link href={`/app/inbox?c=${contact.id}`} className="font-medium underline underline-offset-2">
                到收件匣確認
              </Link>
            </p>
          </div>
        ) : null}
        {thread.note ? (
          <p role="status" className="notice notice-warn mx-4 mb-3">
            {thread.note}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="notice notice-error mx-4 mb-3">
            {error}
          </p>
        ) : null}

        <div className="border-line-soft grid gap-4 border-t px-4 py-4 md:grid-cols-2">
          {channel.platform === "line" ? null : <form onSubmit={sendComment}>
            <label className="label" htmlFor="sim-comment">
              {threads ? t.threads.simulate : "在貼文底下留言"}
            </label>
            <div className="flex gap-2">
              <label className="sr-only" htmlFor="sim-post">
                貼文
              </label>
              <select id="sim-post" className="field w-auto shrink-0" value={postId} onChange={(e) => setPostId(e.target.value)}>
                {SIM_POSTS.map((p, i) => (
                  <option key={p} value={p}>
                    模擬貼文 {i + 1}
                  </option>
                ))}
              </select>
              <input
                id="sim-comment"
                className="field min-w-0"
                value={comment}
                maxLength={500}
                placeholder="例如：+1"
                onChange={(e) => setComment(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-sm mt-2" disabled={pending || !comment.trim()}>
              {threads ? t.threads.simulateSend : "送出留言"}
            </button>
          </form>}

          {threads ? null : <form onSubmit={sendDm}>
            <label className="label" htmlFor="sim-dm">
              傳私訊給帳號
            </label>
            <input
              id="sim-dm"
              className="field"
              value={dm}
              maxLength={500}
              placeholder="輸入訊息，或直接點上面的按鈕"
              onChange={(e) => setDm(e.target.value)}
            />
            <button type="submit" className="btn btn-sm mt-2" disabled={pending || !dm.trim()}>
              送出私訊
            </button>
          </form>}
        </div>
      </section>
    </div>
  );
}
