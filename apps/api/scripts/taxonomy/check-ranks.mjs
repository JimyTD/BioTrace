// Run from apps/api. In a clean checkout check the vision contract. During
// packaging also check every actual rank, including non-collectible ancestors.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { formatRank, t } from "@biotrace/messages";
import { TAXONOMY_RANKS, EXTRA_RANKS } from "../../src/identify/types.ts";

const known = new Set([...TAXONOMY_RANKS, ...EXTRA_RANKS, "other", "unranked"]);
const local = fileURLToPath(new URL("../out/taxonomy-release-1/catalogue/catalogue.sqlite", import.meta.url));
const catalogue = process.argv[2] || process.env.BIOTRACE_CATALOGUE_PATH || (existsSync(local) ? local : null);
let fromDatabase = 0;
if (catalogue) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(catalogue, { readOnly: true });
  try {
    const rows = db.prepare("SELECT DISTINCT rank FROM taxon").all();
    if (!rows.length) throw new Error("No taxonomy ranks in catalogue");
    for (const {rank} of rows) known.add(rank);
    fromDatabase = rows.length;
  } finally {
    db.close();
  }
}
const missing = [...known].filter(rank => {
  const label = formatRank(rank);
  return label === t("common.unknown") || !/^\p{Script=Han}+$/u.test(label);
});
if (missing.length) throw new Error("Missing Chinese rank labels: " + missing.join(", "));
console.log("OK Chinese rank labels", known.size, "including", fromDatabase, "catalogue ranks");
