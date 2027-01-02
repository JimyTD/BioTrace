import { and, desc, eq, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import { db } from "../db/index.js";
import { collectionEntries, observations, sharedCollectionCredits, tripMembers, type Observation } from "../db/schema.js";
import { currentCatalogue } from "../taxonomy/runtime.js";
import { collectionScientificName, parseCatalogTaxon } from "../settle/taxon.js";
import { isTaxonId } from "../taxonomy/contract.js";

/** 旧学名卡无需名录；新键必须与本次确认的节点和驯化位一致。 */
export function hasCardIdentity(obs: Pick<Observation, "taxonKey" | "acceptedTaxonomyJson" | "domesticated">) {
  if (!obs.taxonKey) return false;
  if (!isTaxonId(obs.taxonKey)) return true;
  const bt = parseCatalogTaxon(obs.acceptedTaxonomyJson);
  if (!bt || bt.taxonId !== obs.taxonKey || bt.identity !== (obs.domesticated ? "D" : "O")) return false;
  const kingdom = bt.lineage.find(n => n.rank === "kingdom");
  return !obs.domesticated || !kingdom || kingdom.name === "Animalia";
}

/** 卡片、相遇计数、引入提示和封面共用同一批有效来源。驯化位取观察当前值。 */
export function collectionSourceScope(userId: string, domesticated: boolean) {
  const credited = db.select({ id: sharedCollectionCredits.observationId })
    .from(sharedCollectionCredits)
    .innerJoin(tripMembers, and(
      eq(tripMembers.tripId, sharedCollectionCredits.tripId),
      eq(tripMembers.userId, sharedCollectionCredits.userId),
    ))
    .innerJoin(observations, and(
      eq(observations.id, sharedCollectionCredits.observationId),
      eq(observations.tripId, sharedCollectionCredits.tripId),
      eq(observations.taxonKey, sharedCollectionCredits.taxonKey),
    ))
    .where(eq(sharedCollectionCredits.userId, userId));
  return and(
    eq(observations.status, "settled"),
    isNull(observations.error),
    isNotNull(observations.taxonKey),
    isNotNull(observations.rarity),
    ne(observations.rarity, ""),
    or(isNull(observations.settleTier), ne(observations.settleTier, "none")),
    eq(observations.domesticated, domesticated),
    or(eq(observations.userId, userId), inArray(observations.id, credited)),
  );
}

/** 中断、旧版漏卡或迁移重放后，按有效观察补卡，已有键也要检查是否需要回收。 */
export async function keysForRebuild(userId: string, domesticated: boolean, entries: { taxonKey: string }[]) {
  const keys = new Set(entries.map(entry => entry.taxonKey));
  const rows = await db.selectDistinct({ taxonKey: observations.taxonKey })
    .from(observations).where(collectionSourceScope(userId, domesticated));
  for (const row of rows) if (row.taxonKey) keys.add(row.taxonKey);
  return keys;
}

export async function collectionSource(userId: string, taxonKey: string, domesticated: boolean,
  coverId?: string | null, excludeObservationId?: string) {
  const rows = await db.query.observations.findMany({
    where: and(
      collectionSourceScope(userId, domesticated),
      eq(observations.taxonKey, taxonKey),
      excludeObservationId ? ne(observations.id, excludeObservationId) : undefined,
    ),
    columns: {
      id: true, userId: true, taxonKey: true, domesticated: true, rarity: true, commonName: true,
      scientificName: true, acceptedTaxonomyJson: true, settledAt: true, createdAt: true,
    },
    orderBy: [desc(observations.settledAt), desc(observations.createdAt), desc(observations.id)],
  });
  const sources = rows.filter(hasCardIdentity);
  if (!sources.length) return null;

  const own = sources.filter(o => o.userId === userId);
  const covers = own.length ? own : sources;
  const cover = covers.find(o => o.id === coverId) ?? covers[0];
  const bt = isTaxonId(taxonKey) ? parseCatalogTaxon(cover.acceptedTaxonomyJson) : null;
  // Never reprice a card from a previous opening, even after a cover or membership change.
  let rarity = sources[0].rarity!;
  if (bt) {
    const { catalogue, gradeVersion } = currentCatalogue();
    const grade = catalogue.inspectCard(bt.taxonId, bt.identity)?.grade;
    if (!grade || bt.version !== catalogue.version || bt.gradeVersion !== gradeVersion) {
      throw new Error("Unmigrated collection source");
    }
    rarity = grade;
  }
  const earliest = sources[sources.length - 1];
  return {
    coverObservationId: cover.id,
    commonName: bt?.displayName || cover.commonName,
    scientificName: collectionScientificName(cover),
    rarity,
    firstCollectedAt: earliest.settledAt ?? earliest.createdAt,
  };
}

export async function upsertCollectionFromObservation(obs: Observation) {
  const { upsertCollectionForUser } = await import("./shared-progress.js");
  await upsertCollectionForUser(obs.userId, obs);
}

/** Detach an observation from collection (delete / reidentify start). */
export async function detachObservationFromCollection(
  userId: string,
  observationId: string,
  taxonKey: string | null,
) {
  const candidates = await db.query.collectionEntries.findMany({
    where: and(
      eq(collectionEntries.userId, userId),
      taxonKey
        ? or(
            eq(collectionEntries.coverObservationId, observationId),
            eq(collectionEntries.taxonKey, taxonKey),
          )
        : eq(collectionEntries.coverObservationId, observationId),
    ),
  });

  const { rebuildCollectionTaxonForUser } = await import("./shared-progress.js");
  for (const entry of candidates) {
    await rebuildCollectionTaxonForUser(userId, entry.taxonKey, observationId);
  }

  const { detachObservationFromPets } = await import("./pets.js");
  await detachObservationFromPets(userId, observationId, taxonKey);
}

/** Fix broken covers / orphan entries when listing图鉴. */
export async function sanitizeUserCollection(userId: string) {
  const { rebuildCollectionTaxonForUser } = await import("./shared-progress.js");
  const entries = await db.query.collectionEntries.findMany({
    where: eq(collectionEntries.userId, userId),
    columns: { taxonKey: true },
  });

  for (const key of await keysForRebuild(userId, false, entries)) {
    await rebuildCollectionTaxonForUser(userId, key);
  }

  const { sanitizeUserPets } = await import("./pets.js");
  await sanitizeUserPets(userId);
}

export async function repairCollectionAfterObservationDeleted(
  userId: string,
  deletedObsId: string,
  taxonKey: string | null,
) {
  await detachObservationFromCollection(userId, deletedObsId, taxonKey);
}
