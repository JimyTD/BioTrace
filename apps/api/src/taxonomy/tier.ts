export type SettleTier = "full" | "weak" | "none";

function normalizeRank(rank: string | null | undefined): string {
  return (rank ?? "").trim().toLowerCase().replace(/[\s_-]+/g, "");
}

export function settleTierFromRank(rank: string | null | undefined): SettleTier {
  const r = normalizeRank(rank);
  if (["species", "subspecies", "种", "亚种"].includes(r)) return "full";
  if (["genus", "属"].includes(r)) return "full";
  if (["family", "subfamily", "tribe", "superfamily", "科", "亚科", "族", "总科"].includes(r)) {
    return "weak";
  }
  if (!r) return "none";
  return "none";
}

/** Apply the reliable rank of the chosen node, never a guessed rank from the photo. */
export function catalogueTier(rank: string): SettleTier {
  const r = normalizeRank(rank);
  if (["subgenus","sectionbotany","subsectionbotany","series","subseries","variety","subvariety",
    "form","subform","亚属","变种","变型"].includes(r)) return "full";
  if (["epifamily","supertribe","subtribe","infratribe","亚族"].includes(r)) return "weak";
  return settleTierFromRank(r);
}
