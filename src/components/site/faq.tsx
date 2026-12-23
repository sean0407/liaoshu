import { Blocks, rich, type Block } from "./rich-text";

/** 摺起來的常見問題。文字仍在網頁原始碼裡，搜尋引擎和沒開 JavaScript 的人都讀得到。 */
export function Faq({ items }: { items: readonly { q: string; a: string | Block[] }[] }) {
  return (
    <div className="faq">
      {items.map((item) => (
        <details key={item.q}>
          <summary>{item.q}</summary>
          {typeof item.a === "string" ? (
            <p className="legal">{rich(item.a)}</p>
          ) : (
            <div className="legal">
              <Blocks blocks={item.a} />
            </div>
          )}
        </details>
      ))}
    </div>
  );
}
