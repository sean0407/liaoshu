"use client";

import { useRef } from "react";

/** 泡泡裡直接打字：高度跟著內容走。names 為真時，點一下就能帶入粉絲名稱。 */
export function BubbleText({ label, value, onChange, max, placeholder, tone = "out", names }: { label: string; value: string; onChange: (value: string) => void; max: number; placeholder?: string; tone?: "out" | "comment"; names?: boolean }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const insertName = () => {
    const el = field.current!;
    const next = `${value.slice(0, el.selectionStart)}{{name}}${value.slice(el.selectionEnd)}`;
    if (next.length <= max) onChange(next);
    el.focus();
  };
  return (
    <div className="bubble-edit">
      <div className={`bubble bubble-${tone}`} data-text={value || placeholder}>
        <textarea ref={field} rows={1} aria-label={label} maxLength={max} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
      </div>
      {names ? (
        <button type="button" className="bubble-name" onPointerDown={(event) => event.preventDefault()} onClick={insertName}>
          ＋ 粉絲名稱
        </button>
      ) : null}
    </div>
  );
}
