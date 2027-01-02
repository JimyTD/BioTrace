import { formatRank, hasMessage, t } from "@biotrace/messages";
import { acceptedScientificIfDifferent, isCatalogId, type CatalogTaxon, type CollectionTaxonomy, type Observation } from "./api";

export type NamedTaxon = {
  commonName?: string | null;
  scientificName?: string | null;
  taxonKey?: string | null;
  taxonomy?: CollectionTaxonomy | null;
  catalogTaxon?: CatalogTaxon | null;
  finestReliableRank?: string | null;
};

/** 旧键可能是学名。新键只能用于定位，兼容字段误填时也不能进入标题或索引。 */
export function taxonText(value: string | null | undefined): string | null {
  const text = value?.trim();
  return text && !isCatalogId(text) ? text : null;
}

/** 新阶元可以先登记术语，旧七级和别名仍由 formatRank 处理。 */
export function taxonRankLabel(rank?: string | null) {
  const value = taxonText(rank);
  const key = `rank.${value?.toLowerCase().replace(/[\s_-]+/g, "")}`;
  return hasMessage(key) ? t(key) : formatRank(value);
}

export function taxonDisplay(source: NamedTaxon) {
  const node = source.catalogTaxon ?? source.taxonomy?.bt;
  const scientificName = node
    ? taxonText(node.name)
    : taxonText(source.scientificName) ?? taxonText(source.taxonKey);
  const label = taxonText(node ? node.displayName : source.commonName);
  const commonName = label?.toLowerCase() === scientificName?.toLowerCase() ? null : label;
  return {
    commonName,
    scientificName,
    title: commonName ?? scientificName,
    rank: taxonText(node?.rank ?? source.finestReliableRank),
  };
}

/** 识图原名有差异时保留原文，并以现用学名标明归一结果。 */
export function observationDisplay(obs: Observation) {
  const display = taxonDisplay(obs);
  const raw = taxonText(obs.scientificName);
  const accepted = raw ? acceptedScientificIfDifferent(obs) : null;
  return {
    ...display,
    scientificLine: accepted ? raw : display.commonName ? display.scientificName : null,
    accepted,
  };
}

const LEGACY_RANKS = ["kingdom", "phylum", "class", "order", "family", "genus", "species"] as const;

export function taxonomyRows(taxonomy: CollectionTaxonomy | null | undefined, node = taxonomy?.bt) {
  // 父链可含末端。末端用收集身份对应的名称，不能把驯化型换回普通型。
  if (node) {
    const parents = node.lineage.filter(parent => parent.taxonId !== node.taxonId);
    return [...parents, node].map(item => {
      const names = taxonDisplay({ commonName: item.displayName, scientificName: item.name });
      return { key: item.taxonId, rank: item.rank, ...rowNames(names) };
    }).filter(row => row.primary);
  }
  return LEGACY_RANKS.map(rank => {
    const item = taxonomy?.[rank];
    const names = taxonDisplay({ commonName: item?.name_zh, scientificName: item?.name_la });
    return { key: rank, rank, ...rowNames(names) };
  }).filter(row => row.primary);
}

function rowNames(names: ReturnType<typeof taxonDisplay>) {
  return { primary: names.title, secondary: names.commonName ? names.scientificName : null };
}
