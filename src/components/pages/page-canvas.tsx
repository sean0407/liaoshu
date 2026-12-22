"use client";

import type { ReactNode } from "react";
import { fanText } from "@/i18n/fan";
import { t } from "@/i18n/app";
import { listTexts } from "@/lib/pages/texts";
import type { PageContent, PageLocale } from "@/lib/pages/types";

// 點字修改：把粉絲會依序看到的整段對話一次攤開，每一句都能點。樣子和粉絲看到的一樣。

export function PageCanvas({ page, onEdit }: { page: { title: string; locale: PageLocale; content: PageContent }; onEdit: (key: string) => void }) {
  const { content } = page;
  const fan = fanText(page.locale);
  const texts = new Map(listTexts(page).map((item) => [item.key, item]));
  const edit = (key: string, show?: (value: string) => string) => {
    const item = texts.get(key)!;
    return (
      <button type="button" className="fan-edit" aria-label={t.editor.editText(item.label, item.value)} onClick={() => onEdit(key)}>
        {(show && item.value ? show(item.value) : item.value) || item.label}
      </button>
    );
  };
  const say = (children: ReactNode) => <div className="fan-bubble fan-bubble-host">{children}</div>;
  const draw = content.kind === "draw";

  return (
    <div className="fan-page" data-theme={content.theme} lang={page.locale === "en" ? "en" : "zh-Hant-TW"}>
      <header className="fan-band">
        <div className="fan-column">
          <p className="fan-host">{edit("organizer", fan.hostedBy)}</p>
          <p className="fan-title">{edit("title")}</p>
        </div>
      </header>
      <div className="fan-column fan-talk pb-8">
        {say(edit("intro"))}
        {content.questions.map((question, qi) => (
          <div key={qi} className="contents">
            {say(edit(`questions.${qi}.prompt`))}
            <div className="fan-options">
              {question.options.map((_, oi) => (
                <div key={oi} className="fan-option !cursor-default">
                  {edit(`questions.${qi}.options.${oi}.label`)}
                </div>
              ))}
            </div>
          </div>
        ))}
        {content.kind === "quiz"
          ? content.results.map((_, ri) => (
              <div key={ri} className="fan-result">
                <p className="fan-result-title">{edit(`results.${ri}.title`)}</p>
                <div className="mt-2">{edit(`results.${ri}.body`)}</div>
              </div>
            ))
          : null}
        <p className="fan-aside !pt-3">{t.editor.canvasGift}</p>
        {say(edit("thanks"))}
        <div className="fan-gift">
          <p className="fan-soft">{texts.get("giftName")!.label}</p>
          <p className="font-bold">{edit("giftName")}</p>
          {draw ? (
            <>
              <p className="fan-soft mt-2">{t.editor.rules}</p>
              <div className="text-[0.88rem]">{edit("rules")}</div>
            </>
          ) : (
            <button type="button" className="fan-link mt-1 text-left [overflow-wrap:anywhere]" onClick={() => onEdit("giftUrl")}>
              {content.giftUrl || t.editor.giftUrlEmpty}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
