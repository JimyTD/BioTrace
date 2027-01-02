/** Pure migration rehearsal. Rebuild each projection from observation IDs.
 * This module cannot issue rewards, write the user database or contact a model.
 */
import type { Catalogue, Form } from "./catalogue.js";
import { resolveIdentification, type OfflineObservation } from "./identify.js";

export type ArchivedObservation = {
  id: string;
  ownerId: string;
  photoId: string;
  observedAtMs: number;
  revision: number;
  historicalGrade: string | null;
  legacyKey: string | null;
  identification: OfflineObservation;
  chosenCover?: boolean;
  removed?: boolean;
  sharedWith?: readonly string[];
};

type CardGroup = {
  ownerId: string;
  taxonId: string;
  identity: Form;
  speciesId: string | null;
  name: string;
  displayName: string;
  firstSeenMs: number;
  observations: string[];
  coverPhotoId: string;
  preferredCover: boolean;
  candidateGrade: string | null;
  ancestors: string[];
};

function key(...fields: string[]) {
  return JSON.stringify(fields);
}

export async function rehearseCollection(catalogue: Catalogue, rows: Iterable<ArchivedObservation>) {
  const latest = new Map<string, ArchivedObservation>();
  for (const row of rows) {
    if (!row.ownerId || !row.id || !row.photoId || !Number.isSafeInteger(row.revision) ||
        row.revision < 0 || !Number.isSafeInteger(row.observedAtMs)) throw new Error("Invalid observation");
    const id = key(row.ownerId, row.id);
    const prior = latest.get(id);
    if (!prior || row.revision > prior.revision) latest.set(id, row);
    if (prior && row.revision === prior.revision && JSON.stringify(prior) !== JSON.stringify(row)) {
      throw new Error("Conflicting observation revision");
    }
  }
  const groups = new Map<string, CardGroup>();
  const links = new Map<string, Set<string>>();
  const contributions = new Map<string, Set<string>>();
  const species = new Set<string>();
  const byNode = new Map<string, Set<string>>();
  const history = [];
  const ordered = [...latest.values()].sort((a,b) => a.observedAtMs - b.observedAtMs ||
    a.ownerId.localeCompare(b.ownerId) || a.id.localeCompare(b.id));
  for (const row of ordered) {
    if (row.removed) continue;
    const result = await resolveIdentification(catalogue, row.identification);
    history.push({ row, result });
    if (result.status !== "resolved") continue;
    const cardKey = key(row.ownerId, result.taxonId, result.identity);
    let card = groups.get(cardKey);
    if (!card) {
      card = {
        ownerId: row.ownerId, taxonId: result.taxonId, identity: result.identity, speciesId: result.speciesId,
        name: result.name, displayName: result.displayName, firstSeenMs: row.observedAtMs,
        observations: [], coverPhotoId: row.photoId, preferredCover: false,
        candidateGrade: result.card.grade, ancestors: result.lineage.slice(0,-1).map(n => n.taxonId),
      };
      groups.set(cardKey,card);
      // A subspecies is a distinct node, but it never adds a second species.
      if (result.speciesId) species.add(key(row.ownerId,result.speciesId));
      for (const node of result.lineage) {
        const branch = key(row.ownerId,node.taxonId);
        if (!byNode.has(branch)) byNode.set(branch,new Set());
        byNode.get(branch)!.add(cardKey);
      }
    }
    card.observations.push(row.id);
    if (row.chosenCover && !card.preferredCover) {
      card.coverPhotoId = row.photoId;
      card.preferredCover = true;
    }
    if (row.legacyKey) {
      const legacy = key(row.ownerId,row.legacyKey);
      if (!links.has(legacy)) links.set(legacy,new Set());
      links.get(legacy)!.add(cardKey);
    }
    for (const group of row.sharedWith || []) {
      const shared = key(group,result.taxonId,result.identity);
      if (!contributions.has(shared)) contributions.set(shared,new Set());
      contributions.get(shared)!.add(key(row.ownerId,row.id));
    }
  }
  const index = (map: Map<string, Set<string>>) =>
    [...map].map(([id,values]) => ({ id, values:[...values].sort() }));
  return {
    version:catalogue.version, history, cards:[...groups.values()], ownerSpeciesCount:species.size,
    legacyTargets:index(links), sharedContributions:index(contributions), treeCards:index(byNode),
    pendingGrade:[...groups.values()].filter(card => !card.candidateGrade).length,
    rewardsIssued:0 as const,
  };
}
