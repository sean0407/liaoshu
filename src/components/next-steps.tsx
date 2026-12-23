import Link from "next/link";
import { t } from "@/i18n/app";

export type SetupStep = { label: string; hint: string; cta: string; done: boolean; href: string };

/** 開始使用的步驟：只把下一步做成按鈕，其他的列在下面，一眼看得出還剩什麼 */
export function NextSteps({ steps, large }: { steps: SetupStep[]; large: boolean }) {
  const next = steps.find((step) => !step.done);
  if (!next) return null;
  return (
    <section className="panel mb-8 p-5 sm:p-7" aria-labelledby="next-step">
      <p className="muted text-[0.9rem]">{t.home.progress(steps.filter((s) => s.done).length, steps.length)}</p>
      <h2 id="next-step" className={large ? "h-display mt-1 text-[1.6rem] text-balance sm:text-[2rem]" : "h-display mt-1 text-[1.3rem]"}>
        {next.label}
      </h2>
      <p className="muted mt-1.5 max-w-[36em]">{next.hint}</p>
      <Link href={next.href} className="btn btn-primary mt-4">
        {next.cta}
      </Link>
      <ol className="border-line-soft mt-6 space-y-2 border-t pt-4 text-[0.93rem]">
        {steps.map((step, index) =>
          step === next ? null : (
            <li key={step.label} className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className={`flex size-6 shrink-0 items-center justify-center rounded-full text-[0.8rem] font-medium ${step.done ? "bg-jade text-white" : "border-line text-ink-soft border"}`}
              >
                {step.done ? "✓" : index + 1}
              </span>
              <Link href={step.href} className="text-ink-soft py-1 underline-offset-2 hover:underline">
                {step.label}
                {step.done ? <span className="sr-only">（{t.home.stepDone}）</span> : null}
              </Link>
            </li>
          ),
        )}
      </ol>
    </section>
  );
}
