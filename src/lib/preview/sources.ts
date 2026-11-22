// Public sources behind the Bracket Preview. Every parser throws on anything that doesn't look right
// (too few teams, last season's numbers), so a broken page never replaces good data.
import { teamIdFor } from "./teams";

export const SOURCE_URLS = {
  brackets: "https://www.bracketmatrix.com/",
  net: "https://www.ncaa.com/rankings/basketball-men/d1/ncaa-mens-basketball-net-rankings",
  bpi: "https://site.web.api.espn.com/apis/fitt/v3/sports/basketball/mens-college-basketball/powerindex?region=us&lang=en&limit=400&page=1",
  polls: "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/rankings",
  compare: (season: number) => `https://www.warrennolan.com/basketball/${season}/compare-rankings`,
};

/** The season a date belongs to, named for the spring it ends in: Nov 2026 -> 2027. */
export function seasonOf(date: Date): number {
  return date.getUTCMonth() >= 6 ? date.getUTCFullYear() + 1 : date.getUTCFullYear();
}

/** A page that works but isn't showing this season yet (the NET and KenPom, before December). */
export class NotCurrentError extends Error {}

const DAY = 24 * 60 * 60 * 1000;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_NUMBER = (name: string) => MONTHS.indexOf(name.toLowerCase()) + 1;

function cellsOf(html: string): string[][] {
  return [...html.matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((row) =>
    [...row[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) =>
      c[1]
        .replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&#0?39;|&rsquo;/g, "'")
        .replace(/\s+/g, " ")
        .trim(),
    ),
  );
}

/** The latest month/day that isn't in the future, for pages that leave off the year. */
function recentDate(month: number, day: number, now: Date): Date {
  const d = new Date(Date.UTC(now.getUTCFullYear(), month - 1, day));
  return d.getTime() > now.getTime() + DAY ? new Date(Date.UTC(now.getUTCFullYear() - 1, month - 1, day)) : d;
}

export interface BracketData {
  /** How many published brackets are averaged. */
  total: number;
  /** When the newest of them was published. */
  asOf: string;
  /** teamId -> average seed among the brackets that include the team, and how many do. */
  teams: Record<string, { avgSeed: number; count: number }>;
}

/** Bracket Matrix: the average of dozens of published bracketologists, ESPN and CBS among them. */
export function parseBracketMatrix(html: string, now: Date): BracketData {
  const rows = cellsOf(html);
  const teams: BracketData["teams"] = {};
  const unknown: string[] = [];
  for (const r of rows) {
    if (!r[1] || !/^\d+(\.\d+)?$/.test(r[3] ?? "") || !/^\d+$/.test(r[4] ?? "")) continue;
    const avgSeed = Number(r[3]);
    const count = Number(r[4]);
    if (avgSeed < 1 || avgSeed > 16 || count < 1) continue;
    const id = teamIdFor(r[1]);
    if (id) teams[id] = { avgSeed, count };
    else unknown.push(r[1]);
  }
  if (unknown.length > 3) throw new Error(`Bracket Matrix: unrecognized teams ${unknown.join(", ")}`);
  if (Object.keys(teams).length < 68) throw new Error(`Bracket Matrix: only ${Object.keys(teams).length} teams found`);

  const dates = (rows.find((r) => r.some((c) => /# of brackets/i.test(c))) ?? [])
    .map((c) => c.match(/^(\d{1,2})\/(\d{1,2})$/))
    .filter((m) => m !== null)
    .map((m) => recentDate(Number(m[1]), Number(m[2]), now).getTime());
  if (dates.length === 0) throw new Error("Bracket Matrix: no bracket dates found");
  const newest = new Date(Math.max(...dates));
  if (seasonOf(newest) !== seasonOf(now)) throw new NotCurrentError("Bracket Matrix still shows last season");
  const total = Math.max(...Object.values(teams).map((t) => t.count));
  return { total, asOf: newest.toISOString(), teams };
}

export interface RankData {
  /** When the ranks were current. */
  asOf: string;
  /** teamId -> rank. */
  ranks: Record<string, number>;
}

/** The official NCAA NET. Until its first release each December the page shows last season's. */
export function parseNet(html: string, now: Date): RankData {
  const m = html.match(/Through Games\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/);
  if (!m) throw new Error("NET: no date on the page");
  const asOf = new Date(Date.UTC(Number(m[3]), MONTH_NUMBER(m[1]) - 1, Number(m[2])));
  if (seasonOf(asOf) !== seasonOf(now)) throw new NotCurrentError(`The NET is still from ${m[1]} ${m[3]}`);
  const ranks: Record<string, number> = {};
  for (const r of cellsOf(html)) {
    const id = /^\d+$/.test(r[0] ?? "") && r[1] ? teamIdFor(r[1]) : null;
    if (id) ranks[id] = Number(r[0]);
  }
  if (Object.keys(ranks).length < 340) throw new Error(`NET: only ${Object.keys(ranks).length} teams found`);
  return { asOf: asOf.toISOString(), ranks };
}

/**
 * Warren Nolan's ranking comparison: KenPom, and the NET as a backup to ncaa.com. In November it lists last
 * season's final ranks beside this season's records, dated "games through MAR 15th" with no year, so the page
 * is ignored unless that date is recent.
 */
export function parseComparison(html: string, now: Date): { net: RankData; kenpom: RankData } {
  const m = html.replace(/<[^>]+>/g, " ").match(/games through\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})/i);
  if (!m) throw new Error("Ranking comparison: no date on the page");
  const asOf = recentDate(MONTH_NUMBER(m[1]), Number(m[2]), now);
  if (!(now.getTime() - asOf.getTime() < 21 * DAY)) {
    throw new NotCurrentError("The ranking comparison still shows last season");
  }
  const rows = cellsOf(html);
  const header = rows.find((r) => r.includes("POM") && r.includes("NET"));
  if (!header) throw new Error("Ranking comparison: columns not found");
  const read = (column: string): RankData => {
    const i = header.indexOf(column);
    const ranks: Record<string, number> = {};
    for (const r of rows) {
      const id = r.length >= header.length - 1 && r[0] ? teamIdFor(r[0]) : null;
      if (id && /^\d+$/.test(r[i] ?? "") && Number(r[i]) > 0) ranks[id] = Number(r[i]);
    }
    if (Object.keys(ranks).length < 340) throw new Error(`Ranking comparison: ${column} is incomplete`);
    return { asOf: asOf.toISOString(), ranks };
  };
  return { net: read("NET"), kenpom: read("POM") };
}

/* eslint-disable @typescript-eslint/no-explicit-any -- ESPN payloads are untyped JSON */
export interface BpiData extends RankData {
  /** teamId -> "5-1" */
  records: Record<string, string>;
}

/** ESPN's Basketball Power Index. Stands in for the NET until its first release, and supplies records. */
export function parseBpi(json: any, now: Date): BpiData {
  if (json?.currentSeason?.year !== seasonOf(now)) throw new NotCurrentError("BPI isn't for this season yet");
  const names: string[] = json.categories?.find((c: any) => c.name === "bpi")?.names ?? [];
  const [rank, wins, losses] = ["bpirank", "wins", "losses"].map((n) => names.indexOf(n));
  if (rank < 0 || wins < 0 || losses < 0) throw new Error("BPI: columns not found");
  const ranks: Record<string, number> = {};
  const records: Record<string, string> = {};
  for (const t of json.teams ?? []) {
    const v = t.categories?.find((c: any) => c.name === "bpi")?.values;
    if (!v || !(v[rank] >= 1)) continue;
    ranks[t.team.id] = v[rank];
    records[t.team.id] = `${v[wins]}-${v[losses]}`;
  }
  if (Object.keys(ranks).length < 340) throw new Error(`BPI: only ${Object.keys(ranks).length} teams found`);
  return { asOf: new Date(json.lastUpdated ?? now).toISOString(), ranks, records };
}

export interface PollData {
  asOf: string;
  /** teamId -> poll position, including teams receiving votes (26 and up). */
  ap: Record<string, number>;
  coaches: Record<string, number>;
}

/** AP and Coaches polls, including "others receiving votes". */
export function parsePolls(json: any, now: Date): PollData {
  const read = (type: string) => {
    const poll = json?.rankings?.find((r: any) => r.type === type);
    if (!poll) throw new Error(`Polls: ${type} not found`);
    if (poll.season?.year !== seasonOf(now)) throw new NotCurrentError(`The ${type} poll is from last season`);
    const positions: Record<string, number> = {};
    for (const r of poll.ranks ?? []) positions[r.team.id] = r.current;
    const others = [...(poll.others ?? [])].sort((a: any, b: any) => b.points - a.points);
    others.forEach((r: any, i: number) => {
      positions[r.team.id] = (poll.ranks?.length ?? 25) + 1 + i;
    });
    if (Object.keys(positions).length < 25) throw new Error(`Polls: ${type} is incomplete`);
    return { positions, date: new Date(poll.date).toISOString() };
  };
  const ap = read("ap");
  const coaches = read("usa");
  return { asOf: ap.date, ap: ap.positions, coaches: coaches.positions };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
