import Fuse from "fuse.js";
import { match, pinyin } from "pinyin-pro";
import { isCatalogId, type CatalogTaxon, type CollectionEntry, type PetCollectionEntry, type StatusTag } from "./api";
import { taxonDisplay, taxonText, type NamedTaxon } from "./taxonDisplay";

export type SpeciesSort = "recent" | "rarity" | "name";

/** Higher = rarer. Unknown tiers sort last. */
const RARITY_RANK: Record<string, number> = {
  XR: 7,
  LR: 6,
  UR: 5,
  SSR: 4,
  SR: 3,
  R: 2,
  N: 1,
};

/** Chip order: common → rare. */
export const RARITY_CHIP_ORDER = ["N", "R", "SR", "SSR", "UR", "LR", "XR"] as const;

export function rarityCollectibleRank(tier: string): number {
  return RARITY_RANK[tier] ?? 0;
}

function syllablesOf(name: string): string[] {
  if (!name.trim()) return [];
  const raw = pinyin(name, {
    toneType: "none",
    type: "array",
    nonZh: "consecutive",
    v: true,
  });
  const parts = Array.isArray(raw) ? raw : String(raw).split(/\s+/);
  return parts.map((s) => s.toLowerCase().replace(/[^a-z0-9]/g, "")).filter(Boolean);
}

export type SpeciesIndexRow = {
  id: string;
  sightingCount?: number;
  rowKey: string;
  href: string;
  track: "wild" | "pet";
  catalogTaxon?: CatalogTaxon | null;
  aliases?: string[];
  commonName: string | null;
  scientificName: string | null;
  coverDisplayUrl: string | null;
  updatedAt: string;
  rarity: string | null;
  tags?: StatusTag[];
};

export type IndexedNamed<T extends { id: string; commonName: string | null; scientificName: string | null }> = T & {
  pinyin: string;
  pinyinCompact: string;
  initials: string;
};

export type IndexedSpecies = IndexedNamed<SpeciesIndexRow>;

export function indexNamed<T extends { id: string; commonName: string | null; scientificName: string | null }>(
  entry: T,
): IndexedNamed<T> {
  const syllables = syllablesOf(entry.commonName ?? "");
  return {
    ...entry,
    pinyin: syllables.join(" "),
    pinyinCompact: syllables.join(""),
    initials: syllables.map((s) => s[0] ?? "").join(""),
  };
}

export function indexSpecies(entry: SpeciesIndexRow): IndexedSpecies {
  const { commonName, scientificName } = taxonDisplay(entry);
  return indexNamed({ ...entry, commonName, scientificName });
}

export function wildToIndexRow(entry: CollectionEntry): SpeciesIndexRow {
  return toIndexRow(entry, "wild");
}

export function petToIndexRow(entry: PetCollectionEntry): SpeciesIndexRow {
  return toIndexRow(entry, "pet");
}

function toIndexRow(entry: CollectionEntry | PetCollectionEntry, track: SpeciesIndexRow["track"]): SpeciesIndexRow {
  const catalogTaxon = entry.taxonomy?.bt;
  const { commonName, scientificName } = taxonDisplay(entry);
  const aliases = catalogTaxon ? [
    entry.commonName, entry.scientificName,
    ...catalogTaxon.lineage.flatMap(node => [node.displayName, node.name]),
  ].map(taxonText).filter((name): name is string => !!name && name !== commonName && name !== scientificName) : [];
  return {
    id: entry.id,
    rowKey: catalogTaxon ? `${catalogTaxon.identity}:${catalogTaxon.taxonId}` : `${track}:${entry.id}`,
    href: track === "pet" ? `/collection/species/pet/${entry.id}` : `/collection/species/${entry.id}`,
    track,
    catalogTaxon,
    aliases: [...new Set(aliases)],
    sightingCount: entry.sightingCount,
    commonName,
    scientificName,
    coverDisplayUrl: entry.coverDisplayUrl,
    updatedAt: entry.updatedAt,
    rarity: entry.rarity,
    tags: entry.tags,
  };
}

/** 未归一的旧卡不能按条数猜物种数。普通/驯化两项共享所属种。 */
export function catalogDiversity(entries: readonly SpeciesIndexRow[]) {
  if (!entries.length) return null;
  const species = new Set<string>();
  const subspecies = new Set<string>();
  for (const { catalogTaxon: node } of entries) {
    if (!node) return null;
    if (node.speciesId) species.add(node.speciesId);
    if (node.rank === "subspecies") subspecies.add(node.taxonId);
  }
  return { species: species.size, subspecies: subspecies.size };
}

function haystack(entry: {
  commonName: string | null;
  scientificName: string | null;
  aliases?: string[];
  pinyin: string;
  pinyinCompact: string;
  initials: string;
}): string {
  return [entry.commonName, entry.scientificName, entry.pinyin, entry.pinyinCompact, entry.initials, ...(entry.aliases ?? [])]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function normalizeQuery(q: string): string {
  return q.trim().toLowerCase().replace(/\s+/g, " ");
}

export function buildNamedFuse<T extends IndexedNamed<{ id: string; commonName: string | null; scientificName: string | null }>>(
  entries: T[],
) {
  return new Fuse(entries, {
    keys: [
      { name: "commonName", weight: 2 },
      { name: "scientificName", weight: 1.6 },
      { name: "pinyin", weight: 1.4 },
      { name: "pinyinCompact", weight: 1.4 },
      { name: "initials", weight: 0.7 },
    ],
    threshold: 0.38,
    ignoreLocation: true,
    minMatchCharLength: 1,
    isCaseSensitive: false,
  });
}

export function buildSpeciesFuse(entries: IndexedSpecies[]) {
  return buildNamedFuse(entries);
}

export function filterNamed<T extends IndexedNamed<{ id: string; commonName: string | null; scientificName: string | null }>>(
  entries: T[],
  fuse: Fuse<T> | null,
  query: string,
): T[] {
  const q = normalizeQuery(query);
  if (!q) return entries;
  if (isCatalogId(q)) return [];

  const compact = q.replace(/\s+/g, "");
  const substringHits = entries.filter((e) => {
    const hay = haystack(e);
    if (hay.includes(q) || e.pinyinCompact.includes(compact) || e.initials.startsWith(compact)) {
      return true;
    }
    const name = e.commonName?.trim();
    return Boolean(
      name &&
        match(name, q, {
          precision: "start",
          continuous: false,
          space: "ignore",
          insensitive: true,
          v: true,
        }),
    );
  });
  if (q.length <= 1 || !fuse) return substringHits;

  const fused = fuse.search(q).map((r) => r.item);
  const seen = new Set(substringHits);
  return [...substringHits, ...fused.filter((e) => !seen.has(e))];
}

export function filterSpecies(
  entries: IndexedSpecies[],
  fuse: Fuse<IndexedSpecies> | null,
  query: string,
): IndexedSpecies[] {
  return filterNamed(entries, fuse, query);
}

export function sortSpecies<T extends SpeciesIndexRow>(entries: readonly T[], sort: SpeciesSort): T[] {
  const copy = [...entries];
  if (sort === "recent") {
    copy.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return copy;
  }
  if (sort === "rarity") {
    copy.sort((a, b) => {
      const d = rarityCollectibleRank(b.rarity ?? "") - rarityCollectibleRank(a.rarity ?? "");
      if (d !== 0) return d;
      return speciesEntryName(a).localeCompare(speciesEntryName(b), "zh");
    });
    return copy;
  }
  copy.sort((a, b) => speciesEntryName(a).localeCompare(speciesEntryName(b), "zh"));
  return copy;
}

export function speciesEntryName(entry: NamedTaxon, unnamed = ""): string {
  return taxonDisplay(entry).title ?? unnamed;
}

export function raritiesInEntries(entries: { rarity?: string | null }[]): string[] {
  const present = new Set(
    entries.map((e) => e.rarity).filter((r): r is string => Boolean(r)),
  );
  const known = RARITY_CHIP_ORDER.filter((r) => present.has(r));
  const extra = [...present].filter((r) => !known.includes(r as (typeof RARITY_CHIP_ORDER)[number]));
  extra.sort();
  return [...known, ...extra];
}
