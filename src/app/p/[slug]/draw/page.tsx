import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { FanShell } from "@/components/pages/page-chat";
import { fanText } from "@/i18n/fan";
import { BRAND } from "@/lib/brand";
import { adminDb } from "@/lib/db/client";
import { deadlineText } from "@/lib/pages/deadline";
import { loadProof } from "@/lib/pages/proof";

const load = cache(async (slug: string) => {
  await connection();
  return loadProof(adminDb(), slug);
});

export async function generateMetadata({ params }: PageProps<"/p/[slug]/draw">): Promise<Metadata> {
  const found = await load((await params).slug);
  if (!found) return { title: "404", robots: { index: false } };
  return { title: { absolute: `${fanText(found.page.locale).proof.title}｜${found.page.title}` }, robots: { index: false } };
}

export default async function DrawProofPage({ params }: PageProps<"/p/[slug]/draw">) {
  const found = await load((await params).slug);
  if (!found) notFound();
  const { page, rounds, places } = found;
  const text = fanText(page.locale).proof;
  const [first] = rounds;
  const facts: [string, string][] = first
    ? [
        [text.prize, first.prize],
        ...(page.endsAt ? [[text.deadline, deadlineText(page.endsAt, page.locale)] as [string, string]] : []),
        [text.drawnAt, deadlineText(first.at, page.locale)],
        [text.pool, text.people(first.pool)],
        [text.places, text.people(places)],
      ]
    : [];
  return (
    <FanShell theme={page.theme} locale={page.locale} organizer={page.organizer} title={page.title} slug={page.slug}>
      {first ? (
        <>
          <div className="fan-result">
            <h2 className="fan-result-title">{text.title}</h2>
            <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1">
              {facts.map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="fan-soft">{label}</dt>
                  <dd className="[overflow-wrap:anywhere]">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
          {rounds.map((round, i) => (
            <div key={i} className="fan-bubble fan-bubble-host">
              <h3 className="font-bold">{round.first ? text.winners : text.extra}</h3>
              {round.first ? null : (
                <p className="fan-soft">
                  {text.drawnAt} {deadlineText(round.at, page.locale)}
                </p>
              )}
              <ol className="mt-1 list-decimal space-y-1 pl-6">
                {round.winners.map((winner, n) => (
                  <li key={n} className="[overflow-wrap:anywhere]">
                    {winner ?? <span className="fan-soft">{text.deleted}</span>}
                  </li>
                ))}
              </ol>
            </div>
          ))}
          <p className="fan-soft">{text.how(BRAND.name)}</p>
          <details className="fan-details">
            <summary>{text.rules}</summary>
            <p className="whitespace-pre-wrap">{first.rules}</p>
          </details>
        </>
      ) : (
        <div className="fan-bubble fan-bubble-host">
          <p>{text.waiting(page.endsAt && deadlineText(page.endsAt, page.locale))}</p>
          <p className="fan-soft mt-1">{text.later}</p>
        </div>
      )}
    </FanShell>
  );
}
