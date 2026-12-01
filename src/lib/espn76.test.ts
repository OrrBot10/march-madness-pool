import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { DB } from "./db";
import * as schema from "./db/schema";
import { buildBracket, isPlaceholder, parseScoreboard, slotId, type EspnGame } from "./espn";
import { deriveResults } from "./pool/results";
import { insertSeason, syncSeason } from "./sync";

// A made-up 2027: the real 2026 Round of 64 with 12 slots, three per region, fed by Opening Round games.
// ESPN hasn't posted a real 76-team bracket yet, so its exact headlines are a guess.
const root = path.join(import.meta.dirname, "..", "..");
const fixture: Record<string, unknown> = JSON.parse(
  readFileSync(path.join(root, "test", "fixtures", "espn-2026.json"), "utf8"),
);
const games2026 = Object.keys(fixture).sort().flatMap((d) => parseScoreboard(fixture[d]));
const finalR64 = games2026.filter((g) => g.round === 1);

const FED = [
  ["South", 16], ["South", 11], ["South", 12],
  ["West", 16], ["West", 15], ["West", 11],
  ["East", 16], ["East", 11], ["East", 10],
  ["Midwest", 16], ["Midwest", 15], ["Midwest", 12],
] as const;
const isFed = (region: string | null, seed: number | null) => FED.some(([r, s]) => r === region && s === seed);

const opening = (opts: { played?: boolean; withRegion?: boolean } = {}): EspnGame[] =>
  FED.map(([region, seed], i) => {
    const team = finalR64
      .filter((g) => g.region === region)
      .flatMap((g) => g.competitors)
      .find((c) => c.seed === seed)!;
    return {
      espnId: `open-${i}`,
      round: 0,
      region: opts.withRegion === false ? null : region,
      startAt: "2026-03-17T23:00Z",
      state: opts.played ? "post" : "pre",
      detail: "",
      competitors: [
        { ...team, score: null, winner: !!opts.played },
        { espnId: `99${i}`, name: `Loser ${i}`, seed, score: null, winner: false },
      ],
    };
  });

/** The Round of 64 as it stands on Selection Sunday. */
const tbdR64: EspnGame[] = finalR64.map((g) => ({
  ...g,
  state: "pre",
  competitors: g.competitors.map((c) =>
    isFed(g.region, c.seed) ? { espnId: null, name: "TBD", seed: null, score: null, winner: false } : { ...c, winner: false },
  ) as EspnGame["competitors"],
}));

const event = (headline: string) => ({
  id: "1",
  competitions: [
    {
      notes: [{ headline }],
      competitors: [1, 2].map((id) => ({ team: { id, location: `Team ${id}` }, curatedRank: { current: 16 } })),
    },
  ],
});

describe("reading ESPN's round names", () => {
  it.each([
    ["NCAA Men's Basketball Championship - South Region - Opening Round", 0],
    ["NCAA Men's Basketball Championship - March Madness Opening Round", 0],
    ["NCAA Men's Basketball Championship - West Region - First Four", 0],
    ["NCAA Men's Basketball Championship - East Region - 1st Round", 1],
    ["NCAA Men's Basketball Championship - East Region - First Round", 1],
    ["NCAA Men's Basketball Championship - East Region - Elite 8", 4],
    ["NCAA Men's Basketball Championship - National Championship", 6],
  ])("%s", (headline, round) => {
    expect(parseScoreboard({ events: [event(headline)] }).map((g) => g.round)).toEqual([round]);
  });

  it("reports a round it doesn't know instead of dropping it, and ignores other tournaments", () => {
    const unknown: string[] = [];
    const parsed = parseScoreboard(
      { events: [event("NCAA Men's Basketball Championship - Play-In"), event("NIT - First Round")] },
      (what) => unknown.push(what),
    );
    expect(parsed).toHaveLength(0);
    expect(unknown).toEqual(["NCAA Men's Basketball Championship - Play-In"]);
  });
});

describe("a 76-team bracket", () => {
  it("makes 12 paired slots on Selection Sunday", () => {
    const bracket = buildBracket([...opening(), ...tbdR64]);
    expect(bracket).toHaveLength(64);
    expect(bracket.filter((s) => s.espnIds.length === 2).map((s) => s.id).sort()).toEqual(
      FED.map(([r, s]) => slotId(r, s)).sort(),
    );
    expect(bracket.some((s) => isPlaceholder(s.name))).toBe(false);
  });

  it("makes the same slots once the Opening Round is over", () => {
    const before = buildBracket([...opening(), ...tbdR64]);
    const after = buildBracket([...opening({ played: true }), ...finalR64]);
    expect(after).toEqual(before);
  });

  it("uses placeholders, never guesses, when ESPN leaves off the region", () => {
    const bracket = buildBracket([...opening({ withRegion: false }), ...tbdR64]);
    const waiting = bracket.filter((s) => isPlaceholder(s.name));
    // The 10 seed is the only one of its kind, so that one is certain.
    expect(waiting).toHaveLength(11);
    expect(bracket.find((s) => s.id === "east-10")!.espnIds).toHaveLength(2);
    expect(waiting.every((s) => s.espnIds.length === 0)).toBe(true);
  });

  it("explains a missing Round of 64", () => {
    expect(() => buildBracket(opening())).toThrow("Found 0 of 32 Round of 64 games");
  });
});

describe("playing it out", () => {
  const outcomes = (games: EspnGame[]) =>
    games.map((g) => ({
      round: g.round,
      teamIds: [g.competitors[0].espnId, g.competitors[1].espnId] as [string | null, string | null],
      winnerId: g.state === "post" ? (g.competitors.find((c) => c.winner)?.espnId ?? null) : null,
    }));

  it("doesn't count Opening Round wins", () => {
    const bracket = buildBracket([...opening(), ...tbdR64]);
    const r = deriveResults(bracket, outcomes(opening({ played: true })));
    expect(Object.values(r.wins).every((w) => w === 0)).toBe(true);
    expect(Object.values(r.eliminated).some(Boolean)).toBe(false);
  });

  it("holds back a game with an unexpected team instead of failing", () => {
    const bracket = buildBracket([...opening({ withRegion: false }), ...tbdR64]);
    const r = deriveResults(bracket, outcomes(finalR64));
    expect(r.unknownIds.length).toBeGreaterThan(0);
    expect(r.completedRounds).toBe(0);
  });

  it("fills placeholder slots from the Round of 64 during a sync, then scores normally", { timeout: 60_000 }, async () => {
    const local = drizzle(new PGlite(), { schema });
    await migrate(local, { migrationsFolder: path.join(root, "drizzle") });
    const db = local as unknown as DB;
    const list = [...opening({ withRegion: false }), ...tbdR64];
    await insertSeason(db, { year: 2026, startDay: "20260317", games: list, status: "locked", asOfDay: "20260320" });
    expect((await db.select().from(schema.teams)).filter((t) => t.espnIds.length === 0)).toHaveLength(11);

    const fetcher = async (day: string, onUnknown?: (what: string) => void) => {
      if (day === "20260318") onUnknown?.("Mystery Round");
      return day === "20260319" ? finalR64 : [];
    };
    await syncSeason(2026, { fetcher, db });

    const teams = await db.select().from(schema.teams);
    expect(teams.filter((t) => t.espnIds.length === 0 || isPlaceholder(t.name))).toHaveLength(0);
    const rows = await db.select().from(schema.games);
    const r = deriveResults(
      teams,
      rows.map((g) => ({ round: g.round, teamIds: [g.aEspnId, g.bEspnId], winnerId: g.winnerEspnId })),
    );
    expect(r.unknownIds).toEqual([]);
    expect(r.completedRounds).toBe(1);
    const [season] = await db.select().from(schema.seasons).where(eq(schema.seasons.year, 2026));
    expect(season.lastSyncError).toContain("Mystery Round");
    expect(season.syncedDays).not.toContain("20260318");
  });
});
