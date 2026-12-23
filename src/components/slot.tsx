"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

export type SlotOption = { value: string; label: string };

const MENU_WIDTH = 264;

/** 句子裡可以點的字。點開是一份清單；給了 custom 就能自己打字。 */
export function Slot({ label, value, text, options, onPick, custom, disabled }: { label: string; value: string; text: string; options: SlotOption[]; onPick: (value: string) => void; custom?: { placeholder: string; max: number; onWrite: (text: string) => void }; disabled?: boolean }) {
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState(0);
  const [draft, setDraft] = useState("");

  useLayoutEffect(() => {
    if (!open || !menu.current) return;
    (menu.current.querySelector<HTMLElement>("[aria-pressed=true]") ?? menu.current.querySelector<HTMLElement>("button, input"))?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => !box.current?.contains(event.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  // 選單對齊這個字；太靠右時往左移。打開前就算好，手機才不會先被撐寬
  function toggle() {
    const room = document.documentElement.clientWidth - 12 - MENU_WIDTH - button.current!.getBoundingClientRect().left;
    setLeft(Math.min(0, room));
    setDraft(""); // 上次打到一半沒換上的字不留
    setOpen(!open);
  }

  function close() {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  }

  function write() {
    if (!draft.trim()) return;
    custom!.onWrite(draft.trim());
    setDraft("");
    close();
  }

  return (
    <span ref={box} className="slot-box" onKeyDown={(event) => event.key === "Escape" && open && close()}>
      <button ref={button} type="button" className="slot" disabled={disabled} aria-expanded={open} aria-controls={`${id}-menu`} aria-label={`${label}：${text}`} onClick={toggle}>
        {text}
      </button>
      {open ? (
        <span ref={menu} id={`${id}-menu`} role="group" aria-label={label} className="slot-menu" style={{ left, width: MENU_WIDTH }}>
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={option.value === value}
              onClick={() => {
                onPick(option.value);
                close();
              }}
            >
              {option.label}
            </button>
          ))}
          {custom ? (
            // 這個元件會放在表單裡，表單不能再包表單，所以自己處理 Enter
            <span className="flex gap-1.5 p-1">
              <input
                aria-label={custom.placeholder}
                className="field min-w-0 flex-1 !text-base"
                maxLength={custom.max}
                placeholder={custom.placeholder}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  // 選字中的 Enter 是確認中文字。Safari 這時 isComposing 已經是 false，只能靠 keyCode 229 分辨
                  if (!event.nativeEvent.isComposing && event.keyCode !== 229) write();
                }}
              />
              <button type="button" onClick={write} className="!w-auto shrink-0 !bg-ink !px-3 !text-white" disabled={!draft.trim()}>
                換上
              </button>
            </span>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
