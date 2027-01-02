import { and, eq, inArray, or, type SQL } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  collectionEntries,
  observations,
  sharedCollectionCredits,
  tripMembers,
  type Observation,
} from "../db/schema.js";
import { collectionSource, hasCardIdentity } from "./collection.js";
import { rebuildPetTaxonForUser } from "./pets.js";

async function memberIdsOfTrip(tripId: string): Promise<string[]> {
  const rows = await db.query.tripMembers.findMany({
    where: eq(tripMembers.tripId, tripId),
    columns: { userId: true },
  });
  return rows.map((r) => r.userId);
}

async function rebuildBoth(userId: string, taxonKey: string) {
  await rebuildCollectionTaxonForUser(userId, taxonKey);
  await rebuildPetTaxonForUser(userId, taxonKey);
}

export async function upsertCollectionForUser(userId: string, obs: Observation) {
  if (!obs.taxonKey || obs.status !== "settled") return;
  // 同一节点的驯化位可能翻转，按最新来源同时回收旧卡和补入新卡。
  await rebuildBoth(userId, obs.taxonKey);
}

async function recordCredit(userId: string, obs: Observation) {
  if (!obs.taxonKey) return;
  await db
    .insert(sharedCollectionCredits)
    .values({
      userId,
      tripId: obs.tripId,
      observationId: obs.id,
      taxonKey: obs.taxonKey,
    })
    .onConflictDoUpdate({
      target: [sharedCollectionCredits.userId, sharedCollectionCredits.observationId],
      set: { taxonKey: obs.taxonKey, tripId: obs.tripId },
    });
}

/**
 * Grant shared collection progress to specific users (join backfill) or all current members.
 */
export async function grantSharedProgressForObservation(
  obs: Observation,
  onlyUserIds?: string[],
): Promise<void> {
  if (obs.status !== "settled" || !hasCardIdentity(obs) || !obs.rarity || obs.error || obs.settleTier === "none") return;

  const memberIds = onlyUserIds ?? (await memberIdsOfTrip(obs.tripId));
  const previous = await db.query.sharedCollectionCredits.findMany({
    where: eq(sharedCollectionCredits.observationId, obs.id),
    columns: { userId: true, taxonKey: true },
  });
  for (const uid of memberIds) {
    // 宠物卡从本人观察和共享记录重建，首次点亮前必须已能查到本次贡献。
    if (uid !== obs.userId) {
      await recordCredit(uid, obs);
    }
    await upsertCollectionForUser(uid, obs);
  }
  // 同一观察改投其他 ID 时，覆盖贡献后还需回收旧 ID。入团补录只影响指定成员。
  const oldKeys = new Set<string>();
  for (const credit of previous) {
    if (credit.taxonKey === obs.taxonKey || !memberIds.includes(credit.userId)) continue;
    await rebuildBoth(credit.userId, credit.taxonKey);
    oldKeys.add(credit.taxonKey);
  }
  if (!onlyUserIds) {
    for (const key of oldKeys) await rebuildBoth(obs.userId, key);
  }
}

export async function grantSharedProgressToAllMembers(obs: Observation): Promise<void> {
  await grantSharedProgressForObservation(obs);
}

export async function rebuildCollectionTaxonForUser(userId: string, taxonKey: string, excludeObservationId?: string) {
  const existing = await db.query.collectionEntries.findFirst({
    where: and(eq(collectionEntries.userId, userId), eq(collectionEntries.taxonKey, taxonKey)),
  });
  const source = await collectionSource(userId, taxonKey, false, existing?.coverObservationId, excludeObservationId);
  if (!source) {
    if (existing) await db.delete(collectionEntries).where(eq(collectionEntries.id, existing.id));
    return;
  }

  const { firstCollectedAt, ...fields } = source;
  const data = { ...fields, updatedAt: new Date() };
  if (!existing) {
    await db.insert(collectionEntries).values({
      id: crypto.randomUUID(), userId, taxonKey, ...data, firstCollectedAt,
    }).onConflictDoNothing({ target: [collectionEntries.userId, collectionEntries.taxonKey] });
    return;
  }

  if (existing.coverObservationId === data.coverObservationId && existing.rarity === data.rarity &&
      existing.commonName === data.commonName && existing.scientificName === data.scientificName) return;
  await db.update(collectionEntries).set(data).where(eq(collectionEntries.id, existing.id));
}

async function removeCredits(where: SQL) {
  const credits = await db.delete(sharedCollectionCredits).where(where).returning({
    userId: sharedCollectionCredits.userId,
    taxonKey: sharedCollectionCredits.taxonKey,
  });
  const byUser = new Map<string, Set<string>>();
  for (const c of credits) {
    const keys = byUser.get(c.userId) ?? new Set<string>();
    keys.add(c.taxonKey);
    byUser.set(c.userId, keys);
  }
  for (const [uid, keys] of byUser) {
    for (const key of keys) await rebuildBoth(uid, key);
  }
}

export async function reclaimSharedProgressForUserTrip(userId: string, tripId: string) {
  // 离团者自己的观察将转入私人旅途，其他成员也必须失去这些照片带来的贡献。
  const mine = db.select({ id: observations.id }).from(observations)
    .where(and(eq(observations.tripId, tripId), eq(observations.userId, userId)));
  await removeCredits(and(
    eq(sharedCollectionCredits.tripId, tripId),
    or(eq(sharedCollectionCredits.userId, userId), inArray(sharedCollectionCredits.observationId, mine)),
  )!);
}

export async function revokeCreditsForObservation(observationId: string) {
  await removeCredits(eq(sharedCollectionCredits.observationId, observationId));
}
