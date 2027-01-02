import { emptyTaxonomy, normalizeTaxonomy, type IdentifyResult, type Taxonomy } from "../identify/types.js";
import { resolveIdentification, type OfflineObservation, type ReviewOptions } from "./identify.js";
import { currentCatalogue } from "./runtime.js";
import type { CatalogNode, CatalogTaxon, CatalogDecision } from "./contract.js";
import type { Taxon } from "./catalogue.js";

export type LocalInput = {
  finestReliableRank?: string | null;
  scientificName?: string | null;
  commonName?: string | null;
  taxonomyJson?: string | null;
  domesticated?: boolean;
  identification?: IdentifyResult;
  review?: ReviewOptions;
  previousSelection?: CatalogTaxon | null;
};

export function originalTaxonomyJson(result: IdentifyResult) {
  // Keep ordered ranks and alternatives for offline replays. Never persist provider keys or images.
  return JSON.stringify({ ...result.taxonomy, _vision: {
    lineage: result.lineage, alternatives: result.alternatives, authority: result.authority,
    finest_reliable_rank: result.finest_reliable_rank, domesticated: result.domesticated,
    scientific_name: result.scientific_name, common_name_zh: result.common_name_zh,
    subject_kind: result.subject_kind, subject_living: result.subject_living, eligibility: result.eligibility,
    dom_evidence_zh: result.dom_evidence_zh, breed_zh: result.breed_zh,
  } });
}

function storedResult(input: LocalInput): IdentifyResult {
  let raw: unknown;
  try { raw = JSON.parse(input.taxonomyJson || "null"); } catch { raw = null; }
  const v = (raw as { _vision?: Partial<IdentifyResult> } | null)?._vision;
  const evidence = typeof v === "object" && v ? v : {};
  return {
    common_name_zh: evidence.common_name_zh ?? input.commonName ?? "",
    scientific_name: evidence.scientific_name ?? input.scientificName ?? "",
    taxonomy: normalizeTaxonomy(raw),
    finest_reliable_rank: evidence.finest_reliable_rank ?? input.finestReliableRank ?? "",
    domesticated: evidence.domesticated ?? input.domesticated ?? null,
    dom_evidence_zh: evidence.dom_evidence_zh ?? null,
    breed_zh: evidence.breed_zh ?? null,
    confidence_0_to_1: 0, blurb_zh: "", habitat_zh: "", habit_zh: "", phenology_zh: "", notes: "",
    // Legacy observations reach this path only after the subject eligibility filter.
    subject_kind: evidence.subject_kind ?? "living_organism",
    subject_living: evidence.subject_living ?? true,
    eligibility: evidence.eligibility ?? "collectible",
    ineligibility_reason_zh: "", alternatives: evidence.alternatives,
    lineage: evidence.lineage, authority: evidence.authority,
  };
}

export async function resolveLocal(input: LocalInput) {
  const { catalogue, gradeVersion } = currentCatalogue();
  const result = input.identification ?? storedResult(input);
  const original: OfflineObservation = { ...result, taxonomy: result.lineage?.length ? result.lineage : result.taxonomy };
  // Repricing a stored photo must not call a vision model or forget a prior
  // disambiguation. Reuse it only when it still matches a unique live option.
  const prior = input.previousSelection;
  const replay: ReviewOptions | undefined = prior?.version === catalogue.version && !input.identification ? {
    choose(options) {
      const hits = options.filter(x => x.name === prior.name && x.rank === prior.rank &&
        x.parents.length === prior.lineage.length - 1 && x.parents.every((p, i) =>
          p.rank === prior.lineage[i].rank && p.name === prior.lineage[i].name));
      return hits.length === 1 ? hits[0].number : "unsure";
    },
  } : undefined;
  const resolved = await resolveIdentification(catalogue, original, input.review ?? replay);
  const decision: CatalogDecision = resolved.status === "resolved" ?
    resolved.card.grade ? "fixed" : "ungraded" : resolved.reason;
  const btTrace = {
    version: catalogue.version, gradeVersion, decision, evidence: resolved.evidence, review: resolved.review,
    method: resolved.status === "resolved" ? resolved.method : undefined,
    replay: Boolean(replay && !input.review),
  };
  if (resolved.status !== "resolved") {
    return { decision, taxon: null, grade: null, accepted: { ...result.taxonomy, btTrace } };
  }
  const lineage: CatalogNode[] = resolved.lineage.map((n: Taxon) => ({
    taxonId: n.taxonId, speciesId: n.speciesId, rank: n.rank, name: n.name,
    displayName: catalogue.preferredChinese(n, resolved.identity) ??
      (n.taxonId !== resolved.taxonId ? catalogue.preferredChinese(n) : null) ?? n.name,
  }));
  const taxon: CatalogTaxon = {
    version: catalogue.version, gradeVersion, identity: resolved.identity, taxonId: resolved.taxonId,
    rank: resolved.rank, name: resolved.name, displayName: resolved.displayName, speciesId: resolved.speciesId, lineage,
  };
  const ranks: Taxonomy = emptyTaxonomy();
  const known = Object.fromEntries(lineage.map(n => [n.rank, {
    name_la:n.name, name_zh:n.displayName !== n.name ? n.displayName : null,
  }]));
  Object.assign(ranks,normalizeTaxonomy(known));
  return { decision, taxon, grade: resolved.card.grade, accepted: { ...ranks, bt: taxon, btTrace } };
}
