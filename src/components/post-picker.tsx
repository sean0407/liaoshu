"use client";

import { useEffect, useState } from "react";
import { listPostsAction } from "@/app/actions/campaigns";
import type { Post } from "@/lib/meta/posts";
import { formatDateTime } from "./page";

const split = (value: string) => [...new Set(value.split(/[\n,，]/).map((s) => s.trim()).filter(Boolean))];

/** 從帳號最近的貼文挑幾篇。更舊的貼文不在清單裡，可以自己填貼文 ID。 */
export function PostPicker({ channelId, value, onChange }: { channelId: string; value: string; onChange: (value: string) => void }) {
  const [loaded, setLoaded] = useState<{ channelId: string; posts: Post[] | null } | null>(null);
  useEffect(() => {
    let current = true;
    listPostsAction(channelId)
      .catch(() => null)
      .then((posts) => current && setLoaded({ channelId, posts }));
    return () => {
      current = false;
    };
  }, [channelId]);

  const posts = loaded?.channelId === channelId ? loaded.posts : undefined;
  const chosen = split(value);
  const toggle = (id: string) => onChange((chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]).join("\n"));
  const others = chosen.filter((id) => !posts?.some((p) => p.id === id)).length;

  return (
    <div>
      {posts === undefined ? <p className="muted text-[0.9rem]">正在讀取貼文…</p> : null}
      {posts === null ? <p className="notice notice-warn">讀不到這個帳號的貼文，可以先在下面填貼文 ID。</p> : null}
      {posts?.length === 0 ? <p className="muted text-[0.9rem]">這個帳號還沒有貼文。</p> : null}
      {posts && posts.length > 0 ? (
        <fieldset>
          <legend className="label">選貼文（可以選好幾篇）</legend>
          <div className="border-line divide-line-soft max-h-72 divide-y overflow-y-auto rounded-md border">
            {posts.map((post) => (
              <label key={post.id} className="flex cursor-pointer items-start gap-3 px-3 py-2.5">
                <input type="checkbox" className="mt-1" checked={chosen.includes(post.id)} onChange={() => toggle(post.id)} />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {post.text || "（沒有文字的貼文）"}
                  {post.at ? <span className="faint block text-[0.82rem]">{formatDateTime(post.at)}</span> : null}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      {posts !== undefined ? (
        <details className="mt-2" open={posts === null || others > 0 || undefined}>
          <summary className="w-fit cursor-pointer text-[0.9rem] text-jade-deep underline underline-offset-2">清單裡沒有？直接填貼文 ID</summary>
          <label className="sr-only" htmlFor="post-ids">
            貼文 ID
          </label>
          <textarea id="post-ids" className="field mt-2" rows={2} value={value} placeholder="一行一個" onChange={(e) => onChange(e.target.value)} />
        </details>
      ) : null}
    </div>
  );
}
