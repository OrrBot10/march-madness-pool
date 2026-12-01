// ESPN's public (undocumented) scoreboard API. One request per tournament day.
// groups=100 limits it to NCAA tournament games; headlines look like
// "NCAA Men's Basketball Championship - East Region - 1st Round". In 2027 the field grew to 76 and the
// 4 First Four games became 12 "Opening Round" games, so labels are matched loosely and anything unrecognized
// is reported instead of dropped.
import { REGIONS, type Region } from "@/lib/pool/rules";

const SCOREBOARD = "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard";
/** Position = round: 0 is the Opening Round (the First Four before 2027; not a pool round), 1 the Round of 64 … 6 the title game. */
const ROUND_PATTERNS: RegExp[] = [
  /opening round|first four/i,
  /\b(1st|first) round|round of 64/i,
  /\b(2nd|second) round|round of 32/i,
  /sweet (16|sixteen)|regional semifinal/i,
  /elite (8|eight)|regional final/i,
  /final four|national semifinal/i,
  /national championship|championship game|national final/i,
];

/** Other postseason tournaments, in case ESPN ever groups one in. */
const OTHER_TOURNAMENTS = /\bNIT\b|National Invitation|\bCBI\b|\bCIT\b|\bCrown\b/i;

/** Games per pool round; a round is complete when this many of its games are final. */
export const GAMES_PER_ROUND = [0, 32, 16, 8, 4, 2, 1];

export interface EspnCompetitor {
  espnId: string | null; // null while the opponent is still "TBD" (an Opening Round winner)
  name: string;
  seed: number | null;
  score: number | null;
  winner: boolean;
}

export interface EspnGame {
  espnId: string;
  round: number;
  region: Region | null;
  startAt: string; // ISO
  state: "pre" | "in" | "post";
  detail: string; // "Final", "2nd Half - 5:32", "Thu, March 19th at 12:15 PM EDT"
  competitors: [EspnCompetitor, EspnCompetitor];
}

/* eslint-disable @typescript-eslint/no-explicit-any -- ESPN payloads are untyped JSON */
/** Reads a day's games. `onUnknown` hears about any game whose round couldn't be worked out. */
export function parseScoreboard(json: any, onUnknown: (what: string) => void = () => {}): EspnGame[] {
  const games: EspnGame[] = [];
  for (const event of json?.events ?? []) {
    const comp = event.competitions?.[0];
    const headline: string = comp?.notes?.find((n: any) => n.headline)?.headline ?? "";
    if (OTHER_TOURNAMENTS.test(headline)) continue;
    const round = ROUND_PATTERNS.findIndex((p) => p.test(headline));
    if (round < 0) {
      onUnknown(headline || `game ${event.id} (no headline)`);
      continue;
    }
    const regionMatch = headline.match(/(East|West|South|Midwest) Region/);
    const competitors = (comp.competitors ?? []).map((c: any): EspnCompetitor => {
      const id = c.team?.id;
      const tbd = !id || Number(id) < 0 || /^tbd$/i.test(c.team?.displayName ?? "");
      const seed = Number(c.curatedRank?.current);
      return {
        espnId: tbd ? null : String(id),
        name: tbd ? "TBD" : (c.team.location ?? c.team.displayName),
        seed: seed >= 1 && seed <= 16 ? seed : null,
        score: c.score === undefined || c.score === "" ? null : Number(c.score),
        winner: c.winner === true,
      };
    });
    if (competitors.length !== 2) {
      onUnknown(`${headline} (not two teams)`);
      continue;
    }
    games.push({
      espnId: String(event.id),
      round,
      region: regionMatch ? (regionMatch[1] as Region) : null,
      startAt: comp.startDate ?? comp.date ?? event.date,
      state: comp.status?.type?.state ?? "pre",
      detail: comp.status?.type?.shortDetail ?? comp.status?.type?.detail ?? "",
      competitors: competitors as [EspnCompetitor, EspnCompetitor],
    });
  }
  return games;
}

/** Keeps only the fields parseScoreboard reads, for small test fixtures. */
export function stripScoreboard(json: any) {
  return {
    events: (json?.events ?? []).map((e: any) => {
      const c = e.competitions?.[0] ?? {};
      return {
        id: e.id,
        date: e.date,
        competitions: [
          {
            date: c.date,
            startDate: c.startDate,
            notes: c.notes,
            status: { type: c.status?.type && { state: c.status.type.state, shortDetail: c.status.type.shortDetail } },
            competitors: (c.competitors ?? []).map((x: any) => ({
              score: x.score,
              winner: x.winner,
              curatedRank: x.curatedRank,
              team: x.team && { id: x.team.id, location: x.team.location, displayName: x.team.displayName },
            })),
          },
        ],
      };
    }),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** ESPN's `dates` parameter is a US Eastern calendar day, YYYYMMDD. */
export function easternDay(d: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
  return parts.replaceAll("-", "");
}

export function addDays(day: string, n: number): string {
  const d = new Date(Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8) + n));
  return d.toISOString().slice(0, 10).replaceAll("-", "");
}

export async function fetchDay(day: string, onUnknown?: (what: string) => void): Promise<EspnGame[]> {
  const res = await fetch(`${SCOREBOARD}?dates=${day}&groups=100&limit=200`, { cache: "no-store" });
  if (!res.ok) throw new Error(`ESPN scoreboard ${day}: HTTP ${res.status}`);
  return parseScoreboard(await res.json(), onUnknown);
}

export interface BracketSlot {
  id: string;
  region: Region;
  seed: number;
  name: string;
  /** One ESPN team id, or two for an Opening Round pair; empty until ESPN says who's in it. */
  espnIds: string[];
}

/** Stands in for a slot whose Opening Round teams ESPN hasn't placed yet. Its seed, and so its price, is known. */
export const placeholderName = (region: Region, seed: number) => `${region} ${seed} seed (Opening Round winner)`;
export const isPlaceholder = (name: string) => name.endsWith("(Opening Round winner)");

export const slotId = (region: Region, seed: number) => `${region.toLowerCase()}-${seed}`;

/**
 * Builds the 64 pool slots from the Opening Round and Round of 64 games. An Opening Round pair becomes one slot
 * ("Texas / NC State") holding both ESPN ids, whether or not that game has been played. A slot whose pair ESPN
 * hasn't placed yet gets a placeholder name rather than a guess.
 */
export function buildBracket(games: EspnGame[]): BracketSlot[] {
  const r64 = games.filter((g) => g.round === 1);
  if (r64.length !== GAMES_PER_ROUND[1]) {
    throw new Error(
      `Found ${r64.length} of 32 Round of 64 games. Check the start date, or ESPN may not have posted them all yet`,
    );
  }

  const slots = new Map<string, BracketSlot>();
  for (const g of r64) {
    if (!g.region) throw new Error(`Round of 64 game ${g.espnId} has no region`);
    const seeds = g.competitors.map((c) => c.seed);
    // A TBD opponent may come without a seed; R64 matchups always add up to 17.
    for (const [i, c] of g.competitors.entries()) {
      const seed = c.seed ?? (seeds[1 - i] ? 17 - seeds[1 - i]! : null);
      if (!seed) throw new Error(`Round of 64 game ${g.espnId} has no seeds`);
      const id = slotId(g.region, seed);
      if (slots.has(id)) throw new Error(`ESPN lists two ${g.region} ${seed} seeds`);
      const name = c.espnId ? c.name : placeholderName(g.region, seed);
      slots.set(id, { id, region: g.region, seed, name, espnIds: c.espnId ? [c.espnId] : [] });
    }
  }

  const opening = games.filter((g) => g.round === 0);
  const seedOf = (g: EspnGame) => g.competitors[0].seed ?? g.competitors[1].seed;
  for (const g of opening) {
    const ids = g.competitors.map((c) => c.espnId).filter((id) => id !== null);
    if (ids.length < 2) continue;
    // Already played: the winner is in the Round of 64. Otherwise the game's region says which slot it feeds;
    // without one, it's only certain when a single slot and a single game share that seed.
    const played = [...slots.values()].find((s) => s.espnIds.some((id) => ids.includes(id)));
    const open = [...slots.values()].filter(
      (s) => s.espnIds.length === 0 && s.seed === seedOf(g) && (!g.region || s.region === g.region),
    );
    const certain = g.region !== null || opening.filter((o) => seedOf(o) === seedOf(g)).length === 1;
    const slot = played ?? (certain && open.length === 1 ? open[0] : undefined);
    if (!slot) continue;
    slot.espnIds = ids;
    slot.name = g.competitors.map((c) => c.name).join(" / ");
  }

  const list = [...slots.values()];
  for (const region of REGIONS) {
    const seeds = list.filter((s) => s.region === region).map((s) => s.seed).sort((a, b) => a - b);
    if (seeds.length !== 16 || seeds.some((s, i) => s !== i + 1)) {
      throw new Error(`${region} region is incomplete: found seeds ${seeds.join(", ") || "none"}`);
    }
  }
  return list.sort((a, b) => REGIONS.indexOf(a.region) - REGIONS.indexOf(b.region) || a.seed - b.seed);
}
