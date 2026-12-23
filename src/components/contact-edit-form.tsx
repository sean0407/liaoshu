"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { updateContactAction } from "@/app/actions/contacts";
import type { ActionState } from "@/app/actions/types";
import { ActionMessage, SubmitButton } from "./form-bits";

const initial: ActionState = {};

type Values = { tags: string; email: string; phone: string };

/** 粉絲詳情頁的資料表單：標籤（逗號分隔）、Email、電話 */
export function ContactEditForm({ id, tags, email, phone }: { id: string; tags: string[]; email: string | null; phone: string | null }) {
  const router = useRouter();
  const saved: Values = { tags: tags.join(", "), email: email ?? "", phone: phone ?? "" };
  const savedKey = JSON.stringify(saved);

  // 欄位用受控寫法：儲存失敗時保留使用者剛打的內容。
  const [values, setValues] = useState(saved);
  // 儲存成功、頁面重新整理後，改顯示伺服器整理過的內容（例如去掉重複的標籤）。
  const [syncedKey, setSyncedKey] = useState(savedKey);
  if (syncedKey !== savedKey) {
    setSyncedKey(savedKey);
    setValues(saved);
  }

  const [state, action] = useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await updateContactAction(prev, formData);
    if (result.ok) router.refresh();
    return result;
  }, initial);

  const set = (key: keyof Values) => (event: { target: { value: string } }) =>
    setValues((current) => ({ ...current, [key]: event.target.value }));

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="id" value={id} />
      <div>
        <label className="label" htmlFor="contact-tags">
          標籤
        </label>
        <input
          id="contact-tags"
          name="tags"
          value={values.tags}
          onChange={set("tags")}
          maxLength={600}
          placeholder="例如：VIP, 團購, 已下單"
          aria-describedby="contact-tags-hint"
          className="field"
        />
        <p id="contact-tags-hint" className="hint">
          用逗號分開。最多 20 個，每個最多 30 個字。
        </p>
      </div>
      <div>
        <label className="label" htmlFor="contact-email">
          Email
        </label>
        <input
          id="contact-email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="off"
          value={values.email}
          onChange={set("email")}
          maxLength={254}
          className="field"
        />
      </div>
      <div>
        <label className="label" htmlFor="contact-phone">
          電話
        </label>
        <input
          id="contact-phone"
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          value={values.phone}
          onChange={set("phone")}
          maxLength={30}
          className="field"
        />
      </div>
      <ActionMessage state={state} />
      <SubmitButton>儲存</SubmitButton>
    </form>
  );
}
