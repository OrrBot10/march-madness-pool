import { REGIONS, type Region } from "@/lib/pool/rules";
import type { BpiData, BracketData, PollData, RankData } from "./sources";
import type { PreviewTeam } from "./teams";

/** How much each input counts. KenPom is shown next to teams but never used. */
export const WEIGHTS = { metric: 0.4, brackets: 0.4, polls: 0.2 } as const;

/** The 2027 format: 76 teams, 24 of them in 12 Opening Round games. */
export const FIELD = 76;
const OPENING_AUTO = 12;
const OPENING_AT_LARGE = 12;

/** Where a bracketologist who left a team out is counted as having it, on the 1–76 scale. */
const LEFT_OUT = 90;
/** A team with no votes is treated as no better than this in the polls. */
const UNRANKED = 45;

export interface PreviewInputs {
  teams: PreviewTeam[];
  brackets: BracketData;
  /** The committee's NET, or null before its first release. */
  net: RankData | null;
  bpi: BpiData;
  polls: PollData;
  kenpom: RankData | null;
}

export interface ProjectedTeam {
  id: string;
  name: string;
  conf: string;
  record: string | null;
  avgSeed: number | null;
  bracketCount: number;
  /** Rank in the metric in use: the NET once released, BPI before that. */
  metricRank: number | null;
  ap: number | null;
  coaches: number | null;
  kenpom: number | null;
  /** Projected spot on the 1–76 scale; lower is better. Decides who gets in. */
  score: number;
  bid: "auto" | "at-large" | null;
}

export interface Slot {
  seed: number;
  region: Region;
  /** One team, or two who meet in the Opening Round. */
  teams: ProjectedTeam[];
}

export interface FieldTeam extends ProjectedTeam {
  overall: number;
  seed: number;
  openingRound: boolean;
}

export interface Projection {
  usesNet: boolean;
  /** 64 bracket slots. */
  slots: Slot[];
  /** The whole field in seed-list order. */
  field: FieldTeam[];
  lastFourIn: ProjectedTeam[];
  firstFourOut: ProjectedTeam[];
  nextFourOut: ProjectedTeam[];
}

/** Weighted geometric mean: the gap between 1st and 5th matters far more than between 41st and 45th. */
function blend(parts: { value: number; weight: number }[]): number {
  const total = parts.reduce((s, p) => s + p.weight, 0);
  return Math.exp(parts.reduce((s, p) => s + p.weight * Math.log(p.value + 4), 0) / total) - 4;
}

export function projectBracket(input: PreviewInputs): Projection {
  const metric = input.net ?? input.bpi;
  const scoreIfIn = new Map<string, number>();

  const all: ProjectedTeam[] = input.teams.map((t) => {
    const b = input.brackets.teams[t.id];
    const ap = input.polls.ap[t.id] ?? null;
    const coaches = input.polls.coaches[t.id] ?? null;
    const metricRank = metric.ranks[t.id] ?? null;
    const metricPart = { value: metricRank ?? input.teams.length, weight: WEIGHTS.metric };

    const combine = (bracketPosition: number) => {
      const core = [metricPart, { value: bracketPosition, weight: WEIGHTS.brackets }];
      const votes = [ap, coaches].filter((p) => p !== null);
      const poll = votes.length ? votes.reduce((s, p) => s + p, 0) / votes.length : Math.max(UNRANKED, blend(core));
      return blend([...core, { value: poll, weight: WEIGHTS.polls }]);
    };

    const share = b ? b.count / input.brackets.total : 0;
    const position = b ? (b.avgSeed - 0.5) * 4 + 0.5 : LEFT_OUT;
    // Selection counts the brackets that leave a team out; seeding an automatic bid only asks where it lands if it's in.
    scoreIfIn.set(t.id, combine(position));
    return {
      ...t,
      record: input.bpi.records[t.id] ?? null,
      avgSeed: b?.avgSeed ?? null,
      bracketCount: b?.count ?? 0,
      metricRank,
      ap,
      coaches,
      kenpom: input.kenpom?.ranks[t.id] ?? null,
      score: combine(share * position + (1 - share) * LEFT_OUT),
      bid: null,
    };
  });

  // Automatic bids: each conference's best team. Where brackets list anyone from the league it's one of those,
  // which also keeps out schools that aren't eligible for the tournament.
  for (const conf of new Set(all.map((t) => t.conf))) {
    const league = all.filter((t) => t.conf === conf);
    const listed = league.filter((t) => t.bracketCount > 0);
    const champ = (listed.length ? listed : league).reduce((best, t) => (t.score < best.score ? t : best));
    champ.bid = "auto";
  }

  const rank = (t: ProjectedTeam) => (t.bid === "auto" ? scoreIfIn.get(t.id)! : t.score);
  const byRank = (a: ProjectedTeam, b: ProjectedTeam) => rank(a) - rank(b);
  const autos = all.filter((t) => t.bid === "auto").sort(byRank);
  const others = all.filter((t) => t.bid === null).sort(byRank);
  const atLarge = others.slice(0, FIELD - autos.length);
  const out = others.slice(atLarge.length);
  for (const t of atLarge) t.bid = "at-large";

  // The 12 lowest automatic bids and 12 lowest at-larges play the Opening Round, each against its nearest neighbor.
  const pairUp = (list: ProjectedTeam[]) =>
    Array.from({ length: list.length / 2 }, (_, i) => [list[2 * i], list[2 * i + 1]]);
  const entries = [
    ...autos.slice(0, -OPENING_AUTO).map((t) => [t]),
    ...atLarge.slice(0, -OPENING_AT_LARGE).map((t) => [t]),
    ...pairUp(autos.slice(-OPENING_AUTO)),
    ...pairUp(atLarge.slice(-OPENING_AT_LARGE)),
  ].sort((a, b) => byRank(a[0], b[0]));

  const field = entries
    .flatMap((e, i) => e.map((t) => ({ ...t, seed: Math.floor(i / 4) + 1, openingRound: e.length === 2 })))
    .sort(byRank)
    .map((t, i) => ({ ...t, overall: i + 1 }));

  return {
    usesNet: input.net !== null,
    slots: placeInRegions(entries),
    field,
    lastFourIn: atLarge.slice(-4),
    firstFourOut: out.slice(0, 4),
    nextFourOut: out.slice(4, 8),
  };
}

/** Seeds that could meet in the first two rounds. */
const PODS = [
  [1, 16, 8, 9],
  [5, 12, 4, 13],
  [6, 11, 3, 14],
  [7, 10, 2, 15],
];

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((x, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((p) => [x, ...p]));
}

/**
 * Places each seed line's four entries into regions, keeping teams from one conference apart (the top four seeds
 * especially, as the committee does) and then evening out region strength. Geography isn't modeled.
 */
function placeInRegions(entries: ProjectedTeam[][]): Slot[] {
  const slots: Slot[] = [];
  const strength = new Map<Region, number>(REGIONS.map((r) => [r, 0]));

  for (let seed = 1; seed <= 16; seed++) {
    const line = entries.slice((seed - 1) * 4, seed * 4);
    const pod = PODS.find((p) => p.includes(seed))!;
    let best = { cost: Infinity, order: [0, 1, 2, 3] };
    for (const order of permutations([0, 1, 2, 3])) {
      let cost = 0;
      const totals = REGIONS.map((region, i) => {
        const confs = new Set(line[order[i]].map((t) => t.conf));
        for (const s of slots) {
          if (s.region !== region || !s.teams.some((t) => confs.has(t.conf))) continue;
          if (s.seed + seed === 17) cost += 1000;
          else if (seed <= 4) cost += 300;
          else if (pod.includes(s.seed)) cost += 100;
          else cost += 10;
        }
        return strength.get(region)! + order[i];
      });
      cost += Math.max(...totals) - Math.min(...totals);
      if (cost < best.cost) best = { cost, order };
    }
    REGIONS.forEach((region, i) => {
      const pick = best.order[i];
      slots.push({ seed, region, teams: line[pick] });
      strength.set(region, strength.get(region)! + pick);
    });
  }
  return slots;
}
