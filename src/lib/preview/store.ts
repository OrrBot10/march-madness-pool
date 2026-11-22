import { inArray } from "drizzle-orm";
import { after, connection } from "next/server";
import { getDb } from "@/lib/db";
import { settings } from "@/lib/db/schema";
import { projectBracket, type Projection } from "./project";
import snapshot from "./snapshot.json";
import {
  NotCurrentError,
  parseBpi,
  parseBracketMatrix,
  parseComparison,
  parseNet,
  parsePolls,
  seasonOf,
  SOURCE_URLS,
  type BpiData,
  type BracketData,
  type PollData,
  type RankData,
} from "./sources";
import { TEAMS } from "./teams";

/** The last good copy of each source. */
export interface PreviewSources {
  brackets: BracketData;
  bpi: BpiData;
  polls: PollData;
  net: RankData;
  netBackup: RankData;
  kenpom: RankData;
}

const KEYS = ["brackets", "bpi", "polls", "net", "netBackup", "kenpom"] as const;
const ATTEMPT_KEY = "preview:attempt";

/** How old the last refresh may get before a page view triggers another. */
const REFRESH_EVERY_MS = 6 * 60 * 60 * 1000;

async function get(url: string): Promise<Response> {
  const res = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
    headers: { "User-Agent": "JoshOrrPool/1.0" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return res;
}

/** Fetches every source. Sources fail independently; only those that parsed cleanly are returned. */
export async function fetchSources(now: Date): Promise<{ data: Partial<PreviewSources>; errors: unknown[] }> {
  const jobs: Promise<Partial<PreviewSources>>[] = [
    get(SOURCE_URLS.brackets).then(async (r) => ({ brackets: parseBracketMatrix(await r.text(), now) })),
    get(SOURCE_URLS.bpi).then(async (r) => ({ bpi: parseBpi(await r.json(), now) })),
    get(SOURCE_URLS.polls).then(async (r) => ({ polls: parsePolls(await r.json(), now) })),
    get(SOURCE_URLS.net).then(async (r) => ({ net: parseNet(await r.text(), now) })),
    get(SOURCE_URLS.compare(seasonOf(now))).then(async (r) => {
      const { net, kenpom } = parseComparison(await r.text(), now);
      return { netBackup: net, kenpom };
    }),
  ];
  const results = await Promise.allSettled(jobs);
  return {
    data: Object.assign({}, ...results.map((r) => (r.status === "fulfilled" ? r.value : {}))),
    errors: results.flatMap((r) => (r.status === "rejected" ? [r.reason] : [])),
  };
}

async function save(key: string, value: string) {
  const db = await getDb();
  await db
    .insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value } });
}

async function refresh() {
  const now = new Date();
  await save(ATTEMPT_KEY, now.toISOString()); // first, so other visitors don't start a second refresh
  const { data, errors } = await fetchSources(now);
  for (const key of KEYS) if (data[key]) await save(`preview:${key}`, JSON.stringify(data[key]));
  for (const err of errors) if (!(err instanceof NotCurrentError)) console.error("Bracket preview source failed", err);
}

export interface Preview {
  season: number;
  projection: Projection;
  asOf: { brackets: string; metric: string; polls: string; kenpom: string | null };
  bracketTotal: number;
}

/** Picks this season's data and projects the bracket; null when there isn't enough (the summer). */
export function buildPreview(stored: Partial<PreviewSources>, now: Date): Preview | null {
  const season = seasonOf(now);
  const current = <T extends { asOf: string }>(...candidates: (T | undefined)[]): T | null =>
    candidates
      .filter((c) => c !== undefined)
      .filter((c) => seasonOf(new Date(c.asOf)) === season)
      .sort((a, b) => b.asOf.localeCompare(a.asOf))[0] ?? null;

  const saved = snapshot as unknown as Partial<PreviewSources>;
  const brackets = current(stored.brackets, saved.brackets);
  const bpi = current(stored.bpi, saved.bpi);
  const polls = current(stored.polls, saved.polls);
  if (!brackets || !bpi || !polls) return null;
  const net = current(stored.net, stored.netBackup);
  const kenpom = current(stored.kenpom);

  return {
    season,
    projection: projectBracket({ teams: TEAMS, brackets, net, bpi, polls, kenpom }),
    asOf: { brackets: brackets.asOf, metric: (net ?? bpi).asOf, polls: polls.asOf, kenpom: kenpom?.asOf ?? null },
    bracketTotal: brackets.total,
  };
}

/** The current projection. Views older than a few hours refresh the sources after the page is sent. */
export async function loadPreview(): Promise<Preview | null> {
  await connection();
  const now = new Date();
  const db = await getDb();
  const rows = await db
    .select()
    .from(settings)
    .where(inArray(settings.key, [ATTEMPT_KEY, ...KEYS.map((k) => `preview:${k}`)]));
  const byKey = new Map(rows.map((r) => [r.key, r.value]));

  const attempted = byKey.get(ATTEMPT_KEY);
  if (!attempted || now.getTime() - new Date(attempted).getTime() > REFRESH_EVERY_MS) {
    after(() => refresh().catch((err) => console.error("Bracket preview refresh failed", err)));
  }

  const stored: Record<string, unknown> = {};
  for (const key of KEYS) {
    const value = byKey.get(`preview:${key}`);
    if (value) stored[key] = JSON.parse(value);
  }
  return buildPreview(stored as Partial<PreviewSources>, now);
}
