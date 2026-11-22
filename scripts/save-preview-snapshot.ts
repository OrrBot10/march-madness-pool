// Saves today's Bracket Preview sources to src/lib/preview/snapshot.json, the starting point for a fresh database.
// Usage: npx tsx scripts/save-preview-snapshot.ts
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";

async function main() {
  const out = path.join(import.meta.dirname, "..", "src", "lib", "preview", "snapshot.json");
  if (!existsSync(out)) writeFileSync(out, "{}\n"); // store.ts imports it
  const { fetchSources } = await import("../src/lib/preview/store");
  const { data, errors } = await fetchSources(new Date());
  for (const err of errors) console.log("skipped:", err instanceof Error ? err.message : err);
  const { brackets, bpi, polls } = data;
  if (!brackets || !bpi || !polls) throw new Error("Not enough sources to save a snapshot");
  writeFileSync(out, JSON.stringify({ brackets, bpi, polls }) + "\n");
  console.log("saved");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
