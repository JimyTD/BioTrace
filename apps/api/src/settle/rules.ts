import { TAXONOMY_RANKS, type Taxonomy } from "../identify/types.js";
import type { AcceptedTaxonomy, CatalogDecision, CatalogTaxon } from "../taxonomy/contract.js";
import type { LocalInput } from "../taxonomy/local.js";
import { resolveIntroducedAlert } from "../introduced/index.js";
import { resolveCountry, type CountrySource } from "./country.js";
import { parseTaxonomy } from "./taxon.js";
import { catalogueTier, type SettleTier } from "../taxonomy/tier.js";
export { catalogueTier, settleTierFromRank } from "../taxonomy/tier.js";

export type { SettleTier };

export type SettleComputation = {
  settleTier: SettleTier;
  rarity: string | null;
  countryCode: string | null;
  /** 国别判定来源，仅用于诊断与日后定向重跑，不参与业务逻辑。 */
  countrySource: CountrySource;
  /** 可读地名（天地图逆地理）；离线兜底时可能为 null */
  locationLabel: string | null;
  locationPrecise: boolean;
  alertIntroduced: boolean;
  taxonKey: string | null;
  acceptedTaxonomy: AcceptedTaxonomy | null;
  catalogDecision?: CatalogDecision;
  catalogTaxon?: CatalogTaxon | null;
};

/** 初次结算和地图补标按同一组原名、分类链候选查当地引入种。 */
export function matchNamesForObservation(
  scientificName: string | null | undefined,
  taxonomy: Taxonomy | null,
): string[] {
  const names: string[] = [];
  if (scientificName?.trim()) names.push(scientificName.trim());
  if (taxonomy) {
    for (const rank of [...TAXONOMY_RANKS].reverse()) {
      const n = taxonomy[rank]?.name_la?.trim();
      if (n) names.push(n);
    }
  }
  return names;
}

export async function computeSettle(input: LocalInput & {
  lat?: number | null;
  lng?: number | null;
  finestReliableRank?: string | null;
  scientificName?: string | null;
  commonName?: string | null;
  taxonomyJson?: string | null;
  domesticated?: boolean;
}): Promise<SettleComputation> {
  const country = await resolveCountry(input.lat, input.lng);
  const countryCode = country.code;
  const locationLabel = country.locationLabel;
  const locationPrecise = Boolean(countryCode);
  const { resolveLocal } = await import("../taxonomy/local.js");
  const local = await resolveLocal(input);
  const selected = local.taxon;
  const tier = selected && local.grade ? catalogueTier(selected.rank) : "none";
  const names = selected?.lineage.map(x => x.name) ?? [];
  const alert = selected && tier !== "none" ? resolveIntroducedAlert({
    countryCode, finestReliableRank: selected.speciesId ? "species" : selected.rank,
    scientificName: selected.name, taxonKey: selected.name,
    matchNames: [...names, ...matchNamesForObservation(input.scientificName,parseTaxonomy(input.taxonomyJson))],
  }).alert : false;
  return {
    settleTier:tier, rarity:tier === "none" ? null : local.grade,
    taxonKey:tier === "none" ? null : selected!.taxonId, acceptedTaxonomy:local.accepted,
    catalogTaxon:selected, catalogDecision:local.decision, alertIntroduced:alert,
    countryCode, countrySource:country.source, locationLabel, locationPrecise,
  };
}
