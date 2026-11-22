// Writes src/lib/preview/teams.json: every Division I team with its ESPN id and conference.
// Conferences change each summer, so rerun this once a season.
// Usage: npx tsx scripts/build-preview-teams.ts 2027
import { writeFileSync } from "node:fs";
import path from "node:path";

interface Child {
  name: string;
  shortName?: string;
  abbreviation?: string;
  standings?: { entries?: { team: { id: string; location: string } }[] };
}

async function main() {
  const season = process.argv[2];
  if (!season) throw new Error("Usage: <season year>");
  const res = await fetch(
    `https://site.web.api.espn.com/apis/v2/sports/basketball/mens-college-basketball/standings?season=${season}`,
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json: { children: Child[] } = await res.json();
  const teams = json.children.flatMap((c) =>
    (c.standings?.entries ?? []).map((e) => ({ id: e.team.id, name: e.team.location, conf: c.shortName ?? c.name })),
  );
  teams.sort((a, b) => a.name.localeCompare(b.name));
  const out = path.join(import.meta.dirname, "..", "src", "lib", "preview", "teams.json");
  writeFileSync(out, "[\n" + teams.map((t) => "  " + JSON.stringify(t)).join(",\n") + "\n]\n");
  console.log(`${teams.length} teams, ${new Set(teams.map((t) => t.conf)).size} conferences`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
