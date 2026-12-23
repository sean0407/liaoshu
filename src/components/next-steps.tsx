import Link from "next/link";
import { t } from "@/i18n/app";

export type SetupStep = { label: string; cta: string; done: boolean; href: string };

/** 開始使用的步驟：只給下一步，其他的用圓點表示做了幾步 */
export function NextSteps({ steps, large }: { steps: SetupStep[]; large: boolean }) {
  const next = steps.find((step) => !step.done);
  if (!next) return null;
  const done = steps.filter((s) => s.done).length;
  return (
    <section className="panel mb-8 p-5 sm:p-7" aria-labelledby="next-step">
      <p role="img" aria-label={t.home.progress(done, steps.length)} className="flex gap-1.5">
        {steps.map((step) => (
          <span key={step.label} className={`h-2 w-8 rounded-full ${step.done ? "bg-jade" : step === next ? "bg-marker" : "bg-line"}`} />
        ))}
      </p>
      <h2 id="next-step" className={`h-display mt-3 text-balance ${large ? "text-[1.6rem] sm:text-[2rem]" : "text-[1.3rem]"}`}>
        {next.label}
      </h2>
      <Link href={next.href} className="btn btn-primary mt-4">
        {next.cta}
      </Link>
    </section>
  );
}
