"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { PLAN_ORDER, PLANS } from "@/lib/plans";

const STEPS = 100;
/** 100 位到 10 萬位，越往右一格代表越多人 */
const people = (step: number) => {
  const raw = 10 ** (2 + (step / STEPS) * 3);
  const unit = raw < 1000 ? 50 : raw < 10_000 ? 500 : 5000;
  return Math.round(raw / unit) * unit;
};

/** 拉一下粉絲人數，看會用到哪個方案。here：已經在方案頁，按鈕改成去註冊 */
export function PlanSlider({ here = false }: { here?: boolean }) {
  const id = useId();
  const [step, setStep] = useState(30);
  const fans = people(step);
  const plan = PLAN_ORDER.map((key) => PLANS[key]).find((p) => p.fans === null || fans <= p.fans)!;
  const paid = plan.priceMonthly > 0;
  const text = `${fans.toLocaleString("zh-TW")} 位，${plan.name}`;
  return (
    <div>
      <label htmlFor={id} className="h-display block text-[1.75rem] md:text-[2rem]">
        你有幾位粉絲？
      </label>
      <input id={id} type="range" className="range mt-6" min={0} max={STEPS} value={step} aria-valuetext={text} onChange={(event) => setStep(Number(event.target.value))} />
      <p className="mt-4 flex flex-wrap items-baseline gap-x-3">
        <span className="h-display text-[2.8rem] tabular-nums">{fans.toLocaleString("zh-TW")}</span>位
      </p>
      <p className="mt-1 text-[1.1rem]">
        <b>
          {plan.name} NT$ {plan.priceMonthly.toLocaleString("zh-TW")}
        </b>
        ／月{paid ? "（暫定，還沒開放）" : ""}
      </p>
      {here ? (
        <Link href="/signup" className="btn btn-primary btn-lg mt-5">
          免費註冊
        </Link>
      ) : (
        <Link href="/pricing" className="mt-4 inline-block py-1 font-medium text-jade-deep underline underline-offset-4 hover:text-ink">
          看全部額度
        </Link>
      )}
    </div>
  );
}
