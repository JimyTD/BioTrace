import { and, eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { petCollectionEntries } from "../db/schema.js";
import { petDisplayCommonName } from "../pets/breeds.js";
import { collectionSource, keysForRebuild } from "./collection.js";

/** 旧品种格列，卡上已不展示；继续写空值以免改表。 */
const EMPTY_BREED_JSON = "[]";

export async function rebuildPetTaxonForUser(userId: string, taxonKey: string, excludeObservationId?: string) {
  const existing = await db.query.petCollectionEntries.findFirst({
    where: and(eq(petCollectionEntries.userId, userId), eq(petCollectionEntries.taxonKey, taxonKey)),
  });
  const source = await collectionSource(userId, taxonKey, true, existing?.coverObservationId, excludeObservationId);
  if (!source) {
    if (existing) await db.delete(petCollectionEntries).where(eq(petCollectionEntries.id, existing.id));
    return;
  }

  const { firstCollectedAt, ...fields } = source;
  const commonName = petDisplayCommonName(source.scientificName, source.commonName);
  const data = { ...fields, commonName, updatedAt: new Date() };
  if (!existing) {
    await db.insert(petCollectionEntries).values({
      id: crypto.randomUUID(), userId, taxonKey, ...data, firstCollectedAt,
      litBreedIdsJson: EMPTY_BREED_JSON,
      litFreeBreedsJson: EMPTY_BREED_JSON,
      unregisteredLit: false,
    }).onConflictDoNothing({ target: [petCollectionEntries.userId, petCollectionEntries.taxonKey] });
    return;
  }

  if (existing.coverObservationId === data.coverObservationId && existing.rarity === data.rarity &&
      existing.commonName === commonName && existing.scientificName === data.scientificName) return;
  await db.update(petCollectionEntries).set(data).where(eq(petCollectionEntries.id, existing.id));
}

export async function sanitizeUserPets(userId: string) {
  const entries = await db.query.petCollectionEntries.findMany({
    where: eq(petCollectionEntries.userId, userId),
    columns: { taxonKey: true },
  });
  const keys = await keysForRebuild(userId, true, entries);
  for (const key of keys) await rebuildPetTaxonForUser(userId, key);
}

export async function detachObservationFromPets(
  userId: string,
  observationId: string,
  taxonKey: string | null,
) {
  const candidates = await db.query.petCollectionEntries.findMany({
    where: and(
      eq(petCollectionEntries.userId, userId),
      taxonKey
        ? eq(petCollectionEntries.taxonKey, taxonKey)
        : eq(petCollectionEntries.coverObservationId, observationId),
    ),
  });
  const keys = new Set(candidates.map((e) => e.taxonKey));
  if (taxonKey) keys.add(taxonKey);
  for (const key of keys) {
    await rebuildPetTaxonForUser(userId, key, observationId);
  }
}

