export const TAXONOMY_RANKS = [
  "kingdom",
  "phylum",
  "class",
  "order",
  "family",
  "genus",
  "species",
] as const;

export type TaxonomyRank = (typeof TAXONOMY_RANKS)[number];

// Keep the legacy seven-rank traversal intact. Only these additional keys may
// come from vision. In particular, "bt" is reserved for server-side resolution.
export const EXTRA_RANKS = [
  "domain", "realm", "subkingdom", "subphylum", "infraphylum", "parvphylum",
  "megaclass", "gigaclass", "superclass", "subclass", "infraclass", "subterclass",
  "superorder", "suborder", "infraorder", "parvorder", "nanorder",
  "section zoology", "subsection zoology", "superfamily", "epifamily", "subfamily",
  "supertribe", "tribe", "subtribe", "infratribe", "subgenus", "section botany",
  "subsection botany", "series", "subseries", "subspecies", "variety", "subvariety",
  "form", "subform",
] as const;
type VisionRank = TaxonomyRank | (typeof EXTRA_RANKS)[number];
const visionRanks = new Map<string, VisionRank>([
  ...[...TAXONOMY_RANKS, ...EXTRA_RANKS].map(rank => [rank.replace(" ", ""), rank] as const),
  ["界", "kingdom"], ["门", "phylum"], ["纲", "class"], ["目", "order"], ["亚目", "suborder"],
  ["总科", "superfamily"], ["科", "family"], ["亚科", "subfamily"], ["族", "tribe"],
  ["亚族", "subtribe"], ["属", "genus"], ["亚属", "subgenus"], ["种", "species"],
  ["亚种", "subspecies"], ["变种", "variety"], ["变型", "form"],
  ["ssp", "subspecies"], ["subsp", "subspecies"], ["var", "variety"], ["f", "form"],
]);

function visionRank(key: unknown) {
  return typeof key === "string" ? visionRanks.get(key.toLowerCase().replace(/[\s_.-]+/g, "")) : undefined;
}

export type TaxonomyName = {
  name_la: string | null;
  name_zh: string | null;
};

export type Taxonomy = Record<TaxonomyRank, TaxonomyName> &
  Partial<Record<(typeof EXTRA_RANKS)[number], TaxonomyName>>;

type VisionName = {
  name_la?: string | null;
  name_zh?: string | null;
  la?: string | null;
  zh?: string | null;
  name?: string;
  scientific_name?: string;
  common_name_zh?: string;
  authority?: string;
};
type VisionAlternative = string | (VisionName & { rank?: string });
type VisionLineage = VisionName & { rank: string };

export const SUBJECT_KINDS = [
  "living_organism",
  "human",
  "artifact_or_toy",
  "specimen",
  "depiction_or_media",
  "no_organism",
  "unclear",
] as const;

export type SubjectKind = (typeof SUBJECT_KINDS)[number];

export type Eligibility = "collectible" | "not_collectible";

export type IdentifyResult = {
  /**
   * 留影档短标题（识图 agent 输出，一行内）。仅留影档使用；
   * 展示层统一取 subjectTitle ?? commonName ?? scientificName。
   */
  subject_title_zh?: string;
  common_name_zh: string;
  scientific_name: string;
  taxonomy: Taxonomy;
  /** Ordered evidence for the local resolver, including repeated ranks. */
  lineage?: readonly VisionLineage[];
  authority?: string;
  alternatives?: readonly VisionAlternative[];
  confidence_0_to_1: number;
  finest_reliable_rank: string;
  /** 物种名片：1 句最鲜明的辨识特征，不承担照片鉴定依据。 */
  blurb_zh: string;
  /** 通常在哪里出现；无可靠内容时为空。 */
  habitat_zh: string;
  /** 如何取食、活动、生长或与其他生命发生关系；无可靠内容时为空。 */
  habit_zh: string;
  /** 出现、开花、结果、繁殖或流行的季节规律；无可靠内容时为空。 */
  phenology_zh: string;
  /** 识别说明：先说照片依据，再说不确定；供用户理解本次识别。 */
  notes: string;
  subject_kind: SubjectKind;
  subject_living: boolean;
  eligibility: Eligibility;
  ineligibility_reason_zh: string;
  /**
   * 驯化位：true=驯化型本体，false=野生型本体，null=看不出（下游折 wild）。
   * 只认生物本体，项圈/场景不算。
   */
  domesticated: boolean | null;
  /** 品种中文名；非驯化或认不出时为 null。颜色俗名、串串、物种名不要填。 */
  breed_zh: string | null;
  /** 自报 L1 本体证据，仅审计，不进判卷。 */
  dom_evidence_zh: string | null;
};

/** 落库用：识图 null 折成 wild；非 true 时丢掉品种。 */
export function storedDomIdentity(result: IdentifyResult): {
  domesticated: boolean;
  breedZh: string | null;
  domEvidenceZh: string | null;
} {
  const domesticated = result.domesticated === true;
  const breed = result.breed_zh?.trim() || "";
  const evidence = result.dom_evidence_zh?.trim() || "";
  return {
    domesticated,
    breedZh: domesticated && breed ? breed : null,
    domEvidenceZh: evidence || null,
  };
}

export function normalizeTriBool(raw: unknown): boolean | null {
  if (raw === true || raw === false) return raw;
  if (raw == null) return null;
  const s = String(raw).trim().toLowerCase();
  if (s === "true" || s === "yes" || s === "1") return true;
  if (s === "false" || s === "no" || s === "0") return false;
  return null;
}

export function normalizeOptionalZh(raw: unknown): string | null {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s || s.toLowerCase() === "null") return null;
  return s;
}

export type IdentifyInput = {
  imagePath: string;
  mimeType: string;
  lat?: number | null;
  lng?: number | null;
  capturedAt?: Date | null;
  description?: string | null;
};

export function emptyTaxonomy(): Taxonomy {
  return {
    kingdom: { name_la: null, name_zh: null },
    phylum: { name_la: null, name_zh: null },
    class: { name_la: null, name_zh: null },
    order: { name_la: null, name_zh: null },
    family: { name_la: null, name_zh: null },
    genus: { name_la: null, name_zh: null },
    species: { name_la: null, name_zh: null },
  };
}

/** Copy only name fields, never a model-supplied ID, grade or arbitrary subtree. */
function visionName(raw: unknown): VisionName | undefined {
  if (typeof raw === "string") return raw.trim() ? { name_la: raw } : undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const obj = raw as Record<string, unknown>;
  const name: VisionName = {};
  for (const key of ["name_la", "name_zh", "la", "zh", "name", "scientific_name", "common_name_zh"] as const) {
    const value = obj[key];
    if (typeof value === "string" && value.trim()) name[key] = value;
    else if (value === null && (key === "name_la" || key === "name_zh" || key === "la" || key === "zh")) {
      name[key] = null;
    }
  }
  if (!Object.values(name).some(Boolean)) return;
  if (typeof obj.authority === "string" && obj.authority.trim()) name.authority = obj.authority;
  return name;
}

export function normalizeAlternatives(raw: unknown): VisionAlternative[] {
  const result: VisionAlternative[] = [];
  if (!Array.isArray(raw)) return result;
  for (const item of raw) {
    const name = visionName(item);
    if (!name) continue;
    if (typeof item === "string") result.push(item);
    else if (item.rank == null || item.rank === "") result.push(name);
    else if (visionRank(item.rank)) result.push({ ...name, rank: item.rank });
    if (result.length === 3) break;
  }
  return result;
}

/** Accept legacy objects, ordered rows, and repeated names under one rank. */
export function normalizeIdentifyTaxonomy(raw: unknown, extra?: unknown): Pick<IdentifyResult, "taxonomy" | "lineage"> {
  const taxonomy = emptyTaxonomy();
  const lineage: VisionLineage[] = [];
  const seen = new Set<VisionRank>();
  let keepRows = Array.isArray(raw) || Array.isArray(extra);
  function add(key: unknown, value: unknown) {
    const rank = visionRank(key);
    if (!rank) return;
    const name = visionName(value);
    if (!name) return;
    lineage.push({ ...name, rank });
    const name_la = (name.name_la || name.la || name.scientific_name || name.name)?.trim() || null;
    const name_zh = (name.name_zh || name.zh || name.common_name_zh)?.trim() || null;
    if (name.authority) keepRows = true;
    if (seen.has(rank)) {
      // The single-valued compatibility view cannot settle conflicting claims.
      keepRows = true;
      const prev = taxonomy[rank]!;
      taxonomy[rank] = {
        name_la: prev.name_la === name_la ? name_la : null,
        name_zh: prev.name_zh === name_zh ? name_zh : null,
      };
    } else {
      seen.add(rank);
      taxonomy[rank] = { name_la, name_zh };
    }
  }
  if (Array.isArray(raw)) {
    for (const row of raw) add(row?.rank, row);
  } else if (raw && typeof raw === "object") {
    for (const [key, value] of Object.entries(raw)) {
      if (Array.isArray(value)) {
        keepRows = true;
        for (const row of value) add(key, row);
      } else add(key, value);
    }
  }
  if (Array.isArray(extra)) for (const row of extra) add(row?.rank, row);
  return keepRows && lineage.length ? { taxonomy, lineage } : { taxonomy };
}

export function normalizeTaxonomy(raw: unknown): Taxonomy {
  return normalizeIdentifyTaxonomy(raw).taxonomy;
}

export function normalizeSubjectKind(raw: unknown): SubjectKind {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if ((SUBJECT_KINDS as readonly string[]).includes(s)) return s as SubjectKind;
  return "unclear";
}

export function normalizeEligibility(raw: unknown): Eligibility {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (s === "collectible") return "collectible";
  return "not_collectible";
}
