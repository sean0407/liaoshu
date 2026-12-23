"use client";

import { useId, useState, type KeyboardEvent } from "react";

/** 輸入後按 Enter 或逗號變成一個個小標籤的欄位（關鍵字、標籤用） */
export function TagInput({
  label,
  value,
  onChange,
  placeholder,
  hint,
  max = 50,
  maxLength = 50,
  variant = "tag",
  bare,
}: {
  label: string;
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  hint?: string;
  max?: number;
  maxLength?: number;
  variant?: "keyword" | "tag";
  /** 放在對話泡泡裡：不畫外框，名稱只給螢幕閱讀器 */
  bare?: boolean;
}) {
  const id = useId();
  const [draft, setDraft] = useState("");

  const commit = (raw: string) => {
    const items = raw
      .split(/[,，、\n]/)
      .map((s) => s.trim().slice(0, maxLength))
      .filter(Boolean);
    if (items.length === 0) return;
    const next = [...value];
    for (const item of items) if (!next.includes(item) && next.length < max) next.push(item);
    onChange(next);
    setDraft("");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // 注音／倉頡選字時按 Enter 不算送出。Safari 這時 isComposing 已經是 false，要看 keyCode 229
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commit(draft);
    } else if (event.key === "Backspace" && draft === "" && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  };

  return (
    <div>
      <label className={bare ? "sr-only" : "label"} htmlFor={id}>
        {label}
      </label>
      <div className={`flex flex-wrap items-center gap-1.5 ${bare ? "" : "field focus-within:border-jade focus-within:outline-2 focus-within:outline-jade"}`}>
        {value.map((item) => (
          <span key={item} className={`${variant === "keyword" ? "keyword" : "tag"} inline-flex items-center gap-1`}>
            {item}
            <button
              type="button"
              className="text-ink-soft hover:text-alert"
              aria-label={`移除 ${item}`}
              onClick={() => onChange(value.filter((v) => v !== item))}
            >
              ×
            </button>
          </span>
        ))}
        <input
          id={id}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={() => commit(draft)}
          placeholder={value.length === 0 ? placeholder : undefined}
          className={`min-w-[8rem] flex-1 bg-transparent py-0.5 ${bare ? "min-h-9 text-base" : "outline-none"}`}
        />
      </div>
      {hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}
