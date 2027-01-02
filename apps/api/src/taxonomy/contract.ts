import type { Form } from "./catalogue.js";
import type { Taxonomy } from "../identify/types.js";

export type CatalogNode = {
  taxonId: string;
  speciesId: string | null;
  rank: string;
  name: string;
  displayName: string;
};
export type CatalogTaxon = CatalogNode & {
  version: string;
  gradeVersion: string;
  identity: Form;
  lineage: CatalogNode[];
};
export type AcceptedTaxonomy = Taxonomy & { bt?: CatalogTaxon };
export type CatalogDecision = "fixed" | "ungraded" | "unresolved" | "conflict" | "ineligible" | "identity" | "rank";
export const isTaxonId = (s: unknown): s is string => typeof s === "string" && /^bt_[a-f0-9]{24}$/.test(s);

function checkedNode(v: unknown): v is CatalogNode {
  if (!v || typeof v !== "object") return false;
  const n = v as Partial<CatalogNode>;
  return isTaxonId(n.taxonId) && (n.speciesId === null || isTaxonId(n.speciesId)) &&
    typeof n.name === "string" && !!n.name && typeof n.rank === "string" && !!n.rank &&
    typeof n.displayName === "string" && !!n.displayName;
}

/** Only call on our accepted taxonomy column. A vision result is never trusted to supply this. */
export function parseCatalogTaxon(json?: string | null): CatalogTaxon | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json)?.bt as CatalogTaxon | undefined;
    if (!v || !checkedNode(v) || typeof v.version !== "string" || !v.version ||
        typeof v.gradeVersion !== "string" || !v.gradeVersion || !["O","D"].includes(v.identity) ||
        !Array.isArray(v.lineage) || !v.lineage.every(checkedNode)) return null;
    const leaf = v.lineage.at(-1);
    if (!leaf || leaf.taxonId !== v.taxonId || leaf.rank !== v.rank ||
        leaf.name !== v.name || leaf.speciesId !== v.speciesId ||
        new Set(v.lineage.map(n => n.taxonId)).size !== v.lineage.length) return null;
    return v;
  } catch {
    return null;
  }
}
