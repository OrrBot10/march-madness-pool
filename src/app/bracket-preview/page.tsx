import type { Metadata } from "next";
import Link from "next/link";
import { CourtLines } from "@/components/CourtLines";
import { getSeason } from "@/lib/data";
import { money, pct } from "@/lib/format";
import { REGIONS, priceForSeed } from "@/lib/pool/rules";
import { FIELD, WEIGHTS, type ProjectedTeam, type Projection, type Slot } from "@/lib/preview/project";
import { SOURCE_URLS } from "@/lib/preview/sources";
import { loadPreview } from "@/lib/preview/store";

export const metadata: Metadata = { title: "Bracket Preview" };

/** Round of 64 matchups in bracket order. */
const MATCHUPS = [
  [1, 16],
  [8, 9],
  [5, 12],
  [4, 13],
  [6, 11],
  [3, 14],
  [7, 10],
  [2, 15],
];

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export default async function BracketPreviewPage() {
  const preview = await loadPreview();
  if (!preview) {
    return (
      <div className="space-y-2">
        <h1 className="text-2xl">Bracket preview</h1>
        <p className="text-sm text-muted">The next projection starts in November, once the season’s polls and brackets are out.</p>
      </div>
    );
  }

  const { season, projection, asOf, bracketTotal } = preview;
  const official = await getSeason(season);
  const metricName = projection.usesNet ? "NET" : "BPI";
  const hasKenpom = asOf.kenpom !== null;

  return (
    <div className="space-y-5">
      <section className="banner relative overflow-hidden rounded-xl p-5 text-white sm:p-6">
        <CourtLines className="text-white/[0.09]" />
        <div className="relative">
          <div className="display text-sm font-semibold uppercase tracking-widest text-sky">If it started today</div>
          <h1 className="mt-1 text-3xl">{season} bracket preview</h1>
          <p className="mt-2 max-w-2xl text-sm text-white/80">
            Our own projection of the {FIELD}-team field, blending {bracketTotal} bracketologists, the{" "}
            {projection.usesNet ? "selection committee’s NET rankings" : "computer rankings"} and the polls. Start
            scouting your shares.
          </p>
          <p className="mt-3 text-xs text-white/60">
            Brackets through {day(asOf.brackets)} · {metricName} {day(asOf.metric)} · Polls {day(asOf.polls)}
            {asOf.kenpom && ` · KenPom ${day(asOf.kenpom)}`}
          </p>
        </div>
      </section>

      {official?.active && official.status !== "setup" && (
        <p className="rounded-lg border border-line bg-surface px-4 py-3 text-sm">
          The {season} pool is set up, so this projection is just for fun now.{" "}
          <Link href="/picks" className="font-semibold text-accent hover:underline">
            Go to the real bracket →
          </Link>
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {REGIONS.map((region) => (
          <RegionCard key={region} region={region} slots={projection.slots.filter((s) => s.region === region)} />
        ))}
      </div>

      <Bubble projection={projection} />
      <FieldTable projection={projection} metricName={metricName} bracketTotal={bracketTotal} hasKenpom={hasKenpom} />
      <HowItWorks usesNet={projection.usesNet} hasKenpom={hasKenpom} season={season} bracketTotal={bracketTotal} />
    </div>
  );
}

function RegionCard({ region, slots }: { region: string; slots: Slot[] }) {
  return (
    <section className="overflow-hidden rounded-lg border border-line bg-surface">
      <h2 className="border-b border-line bg-chip px-3 py-1.5 text-sm font-semibold uppercase tracking-wide">{region}</h2>
      <ul className="divide-y divide-line text-sm">
        {MATCHUPS.map((seeds) => (
          <li key={seeds[0]} className="px-3 py-1">
            {seeds.map((seed) => (
              <SlotRow key={seed} slot={slots.find((s) => s.seed === seed)!} />
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

function SlotRow({ slot }: { slot: Slot }) {
  return (
    <div className="grid grid-cols-[1.5rem_minmax(0,1fr)_2.5rem] items-baseline gap-2 py-0.5">
      <span className="text-right text-muted tabular">{slot.seed}</span>
      <span>
        {slot.teams.map((t, i) => (
          <span key={t.id}>
            {i > 0 && <span className="text-muted"> / </span>}
            <span className="font-medium">{t.name}</span>
            {t.kenpom !== null && (
              <span className="ml-1 text-[11px] text-muted" title="KenPom rank">
                KP {t.kenpom}
              </span>
            )}
          </span>
        ))}
        {slot.teams.length > 1 && (
          <span
            title="One team in our pool: you get whichever wins the play-in"
            className="ml-1.5 whitespace-nowrap rounded bg-chip px-1 py-0.5 text-[10px] text-muted"
          >
            play-in pair
          </span>
        )}
      </span>
      <span className="text-right text-xs text-muted tabular">{money(priceForSeed(slot.seed), { whole: true })}</span>
    </div>
  );
}

function Bubble({ projection }: { projection: Projection }) {
  const groups: [string, ProjectedTeam[]][] = [
    ["Last four in", projection.lastFourIn],
    ["First four out", projection.firstFourOut],
    ["Next four out", projection.nextFourOut],
  ];
  return (
    <section className="rounded-lg border border-line bg-surface p-4">
      <h2 className="text-lg">On the bubble</h2>
      <div className="mt-2 grid gap-3 sm:grid-cols-3">
        {groups.map(([label, teams]) => (
          <div key={label}>
            <h3 className="text-xs font-medium uppercase tracking-wide text-muted">{label}</h3>
            <ul className="mt-1 text-sm">
              {teams.map((t) => (
                <li key={t.id}>
                  {t.name} <span className="text-xs text-muted">{t.record}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function FieldTable(props: {
  projection: Projection;
  metricName: string;
  bracketTotal: number;
  hasKenpom: boolean;
}) {
  const { projection, metricName, bracketTotal, hasKenpom } = props;
  const head = "px-2.5 py-2 text-right font-medium";
  const cell = "px-2.5 py-1 text-right";
  return (
    <section>
      <h2 className="text-lg">The full field</h2>
      <div className="mt-2 overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full min-w-[680px] text-sm tabular">
          <thead className="bg-navy text-left text-xs text-white">
            <tr>
              <th className={head}>#</th>
              <th className={head}>Seed</th>
              <th className="px-2.5 py-2 font-medium">Team</th>
              <th className="px-2.5 py-2 font-medium">Conference</th>
              <th className={head}>Record</th>
              <th className={head}>Avg. seed</th>
              <th className={head}>In brackets</th>
              <th className={head}>{metricName}</th>
              <th className={head}>AP</th>
              <th className={head}>Coaches</th>
              {hasKenpom && <th className={`${head} italic`}>KenPom*</th>}
            </tr>
          </thead>
          <tbody>
            {projection.field.map((t) => (
              <tr key={t.id} className="border-t border-line even:bg-chip/70 hover:bg-sky/15">
                <td className={`${cell} text-muted`}>{t.overall}</td>
                <td className={`${cell} font-semibold`}>{t.seed}</td>
                <td className="whitespace-nowrap px-2.5 py-1 font-medium">
                  {t.name}
                  {t.bid === "auto" && (
                    <span className="ml-1.5 text-[11px] font-normal text-muted" title="Projected conference champion">
                      auto bid
                    </span>
                  )}
                  {t.openingRound && (
                    <span className="ml-1.5 rounded bg-chip px-1 py-0.5 text-[10px] font-normal text-muted">
                      play-in
                    </span>
                  )}
                </td>
                <td className="whitespace-nowrap px-2.5 py-1 text-muted">{t.conf}</td>
                <td className={cell}>{t.record}</td>
                <td className={cell}>{t.avgSeed?.toFixed(1) ?? "—"}</td>
                <td className={`${cell} text-muted`}>{pct(t.bracketCount / bracketTotal)}</td>
                <td className={cell}>{t.metricRank ?? "—"}</td>
                <td className={cell}>{t.ap !== null && t.ap <= 25 ? t.ap : t.ap !== null ? "rv" : ""}</td>
                <td className={cell}>{t.coaches !== null && t.coaches <= 25 ? t.coaches : t.coaches !== null ? "rv" : ""}</td>
                {hasKenpom && <td className={`${cell} italic text-muted`}>{t.kenpom ?? "—"}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-xs text-muted">
        rv = receiving votes.{hasKenpom && " *KenPom is shown for comparison and doesn’t affect the seeds."}
      </p>
    </section>
  );
}

function HowItWorks(props: { usesNet: boolean; hasKenpom: boolean; season: number; bracketTotal: number }) {
  const link = "font-medium text-accent hover:underline";
  return (
    <section className="max-w-3xl text-sm leading-relaxed">
      <h2 className="text-lg">How it’s projected</h2>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        <li>
          <strong>{pct(WEIGHTS.metric)} NET,</strong> the ranking the selection committee sorts teams by.{" "}
          {props.usesNet ? (
            <a href={SOURCE_URLS.net} className={link}>
              Source: NCAA
            </a>
          ) : (
            <>
              The NCAA hasn’t released it for this season yet, so ESPN’s BPI is standing in. The NET takes over
              automatically when it’s published, usually in early December.
            </>
          )}
        </li>
        <li>
          <strong>{pct(WEIGHTS.brackets)} bracketologists:</strong> the average seed across {props.bracketTotal}{" "}
          published brackets, ESPN and CBS among them, collected by{" "}
          <a href={SOURCE_URLS.brackets} className={link}>
            Bracket Matrix
          </a>
          .
        </li>
        <li>
          <strong>{pct(WEIGHTS.polls)} polls:</strong> the AP and Coaches polls, including teams receiving votes.
        </li>
        <li>
          Each conference’s top team gets its automatic bid; the best of the rest fill out {FIELD}. The last 12 of each
          meet in the NCAA’s new Opening Round, which doesn’t count here: each pair is one team, and you get whichever
          survives.
        </li>
        <li>Regions keep conference teams apart and balance strength. Geography isn’t considered.</li>
        <li>
          {props.hasKenpom ? (
            <>
              KenPom ranks, from{" "}
              <a href={SOURCE_URLS.compare(props.season)} className={link}>
                Warren Nolan
              </a>
              , are shown for comparison only.
            </>
          ) : (
            "KenPom ranks will appear next to each team, for comparison only, once a source publishes this season’s."
          )}
        </li>
      </ul>
      <p className="mt-2 text-muted">
        Just for fun: the real bracket comes out on Selection Sunday, and share prices follow the real seeds.
      </p>
    </section>
  );
}
