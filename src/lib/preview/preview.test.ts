import { describe, expect, it, vi } from "vitest";
import { REGIONS } from "@/lib/pool/rules";
import { projectBracket, type PreviewInputs } from "./project";
import snapshot from "./snapshot.json";
import {
  NotCurrentError,
  parseBpi,
  parseBracketMatrix,
  parseComparison,
  parseNet,
  parsePolls,
  seasonOf,
  type RankData,
} from "./sources";
import { TEAMS, teamIdFor } from "./teams";

vi.mock("next/server", () => ({ after: () => {}, connection: async () => {} }));

const NOV = new Date("2026-11-22T12:00:00Z");
const DEC = new Date("2026-12-08T12:00:00Z");

const saved = snapshot as unknown as Pick<PreviewInputs, "brackets" | "bpi" | "polls">;
const inputs: PreviewInputs = { teams: TEAMS, ...saved, net: null, kenpom: null };
const ranksInOrder = (ids: string[]): RankData => ({
  asOf: DEC.toISOString(),
  ranks: Object.fromEntries(ids.map((id, i) => [id, i + 1])),
});
const id = (name: string) => teamIdFor(name)!;

const row = (cells: (string | number)[]) => `<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
const netPage = (through: string) =>
  `<p>Through Games ${through}</p><table>${TEAMS.map((t, i) => row([i + 1, t.name, "5-0"])).join("")}</table>`;
const comparePage = (through: string) =>
  `NET Rank updated for games through <b>${through}</b><table>` +
  row(["Team", "Record", "NET", "BPI", "POM"]) +
  TEAMS.map((t, i) => row([t.name, "5-0", i + 1, i + 1, TEAMS.length - i])).join("") +
  "</table>";

describe("team names", () => {
  it.each([
    ["Miami (FLA.)", "Miami"],
    ["Miami (Ohio)", "Miami (OH)"],
    ["St. John's (NY)", "St. John's"],
    ["Saint Mary's College", "Saint Mary's"],
    ["Michigan St.", "Michigan State"],
    ["Mississippi", "Ole Miss"],
    ["Southern California", "USC"],
  ])("%s is %s", (from, to) => {
    expect(teamIdFor(from)).toBe(TEAMS.find((t) => t.name === to)!.id);
  });

  it("doesn't guess at unknown schools", () => {
    expect(teamIdFor("Saint Francis")).toBeNull();
  });
});

describe("rejecting last season's numbers", () => {
  it("ignores the NET until this season's is out", () => {
    expect(() => parseNet(netPage("Apr. 06 2026"), NOV)).toThrow(NotCurrentError);
    expect(Object.keys(parseNet(netPage("Dec. 07 2026"), DEC).ranks)).toHaveLength(TEAMS.length);
  });

  it("ignores a ranking comparison dated last March, which is what it shows in November", () => {
    expect(() => parseComparison(comparePage("MAR 15th"), NOV)).toThrow(NotCurrentError);
    const { net, kenpom } = parseComparison(comparePage("DEC 7th"), DEC);
    expect(net.ranks[TEAMS[0].id]).toBe(1);
    expect(kenpom.ranks[TEAMS[0].id]).toBe(TEAMS.length);
  });

  it("ignores polls, BPI and brackets from another season", () => {
    const poll = (type: string) => ({ type, season: { year: 2026 }, ranks: [], date: "2026-04-07T00:00:00Z" });
    expect(() => parsePolls({ rankings: [poll("ap"), poll("usa")] }, NOV)).toThrow(NotCurrentError);
    expect(() => parseBpi({ currentSeason: { year: 2026 } }, NOV)).toThrow(NotCurrentError);
    const matrix =
      row(["", "", "# of Brackets", "", "3/15"]) + TEAMS.slice(0, 80).map((t) => row([1, t.name, t.conf, "5.0", 50])).join("");
    expect(() => parseBracketMatrix(matrix, NOV)).toThrow(NotCurrentError);
  });

  it("rejects a page that lost most of its teams", () => {
    expect(() => parseNet("Through Games Dec. 07 2026" + row([1, "Duke"]), DEC)).toThrow("only 1 teams");
  });

  it("names seasons by the spring they end in", () => {
    expect(seasonOf(NOV)).toBe(2027);
    expect(seasonOf(new Date("2027-03-14T00:00:00Z"))).toBe(2027);
  });
});

describe("the projection", () => {
  const p = projectBracket(inputs);

  it("fills 64 slots with 76 different teams, 12 of the slots Opening Round pairs", () => {
    expect(p.slots).toHaveLength(64);
    expect(p.slots.filter((s) => s.teams.length === 2)).toHaveLength(12);
    expect(new Set(p.slots.flatMap((s) => s.teams.map((t) => t.id))).size).toBe(76);
    for (const region of REGIONS) {
      const seeds = p.slots.filter((s) => s.region === region).map((s) => s.seed).sort((a, b) => a - b);
      expect(seeds).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    }
  });

  it("gives every conference exactly one automatic bid", () => {
    const autos = p.field.filter((t) => t.bid === "auto").map((t) => t.conf);
    expect(autos.sort()).toEqual([...new Set(TEAMS.map((t) => t.conf))].sort());
  });

  it("pairs automatic bids with automatic bids and at-larges with at-larges in the Opening Round", () => {
    const pairs = p.slots.filter((s) => s.teams.length === 2).map((s) => s.teams.map((t) => t.bid).join());
    expect(pairs.filter((b) => b === "auto,auto")).toHaveLength(6);
    expect(pairs.filter((b) => b === "at-large,at-large")).toHaveLength(6);
  });

  it("has no Round of 64 games between conference teams", () => {
    for (const s of p.slots) {
      const opponent = p.slots.find((o) => o.region === s.region && o.seed === 17 - s.seed)!;
      for (const t of s.teams) expect(opponent.teams.map((o) => o.conf)).not.toContain(t.conf);
    }
  });

  it("leaves bubble teams out of the field", () => {
    const inField = new Set(p.field.map((t) => t.id));
    for (const t of [...p.firstFourOut, ...p.nextFourOut]) expect(inField.has(t.id)).toBe(false);
    for (const t of p.lastFourIn) expect(inField.has(t.id)).toBe(true);
  });

  it("uses the NET instead of BPI once it's out, and it moves teams", () => {
    const order = [id("Iowa State"), ...TEAMS.map((t) => t.id).filter((t) => t !== id("Iowa State"))];
    const withNet = projectBracket({ ...inputs, net: ranksInOrder(order) });
    const spot = (q: typeof p) => q.field.find((t) => t.id === id("Iowa State"))!;
    expect(withNet.usesNet).toBe(true);
    expect(spot(withNet).metricRank).toBe(1);
    expect(spot(withNet).overall).toBeLessThan(spot(p).overall);
  });

  it("shows KenPom without letting it change anything", () => {
    const withKenpom = projectBracket({ ...inputs, kenpom: ranksInOrder(TEAMS.map((t) => t.id).reverse()) });
    expect(withKenpom.field.map((t) => [t.id, t.seed])).toEqual(p.field.map((t) => [t.id, t.seed]));
    expect(withKenpom.field[0].kenpom).not.toBeNull();
  });
});

describe("choosing between stored and saved data", async () => {
  const { buildPreview } = await import("./store");

  it("falls back to the saved snapshot, and to nothing in another season", () => {
    expect(buildPreview({}, NOV)?.season).toBe(2027);
    expect(buildPreview({}, new Date("2027-11-10T00:00:00Z"))).toBeNull();
  });

  it("prefers the newest NET and ignores a stored one from last season", () => {
    const order = TEAMS.map((t) => t.id);
    const old = { ...ranksInOrder(order), asOf: "2026-04-06T00:00:00Z" };
    expect(buildPreview({ net: old }, DEC)!.projection.usesNet).toBe(false);
    const backup = { ...ranksInOrder([...order].reverse()), asOf: "2026-12-08T00:00:00Z" };
    const main = { ...ranksInOrder(order), asOf: "2026-12-07T00:00:00Z" };
    expect(buildPreview({ net: main, netBackup: backup }, DEC)!.asOf.metric).toBe(backup.asOf);
  });
});
