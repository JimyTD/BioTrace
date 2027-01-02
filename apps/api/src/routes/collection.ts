import { Hono } from "hono";
import { and, count, desc, eq, inArray } from "drizzle-orm";
import { requireUser, type Variables } from "../auth.js";
import { db } from "../db/index.js";
import { collectionEntries, collectionRedirects, observations, petCollectionEntries } from "../db/schema.js";
import { apiError } from "../errors.js";
import { collectionSourceScope, sanitizeUserCollection } from "../services/collection.js";
import { rebuildPetTaxonForUser } from "../services/pets.js";
import { rebuildCollectionTaxonForUser } from "../services/shared-progress.js";
import { listTripsForUser } from "../services/trip-share.js";
import { displayBreedLabel } from "../pets/breeds.js";
import {
  observationDisplayUrl,
  serializeCollectionEntry,
  serializePetCollectionEntry,
} from "../serialize.js";
import { collectionScientificName, parseCollectionTaxonomy } from "../settle/taxon.js";

export const collectionRoutes = new Hono<{ Variables: Variables }>();
collectionRoutes.use("*", requireUser);

async function introducedTaxonKeys(userId: string, domesticated: boolean): Promise<Set<string>> {
  const rows = await db.query.observations.findMany({
    where: and(
      collectionSourceScope(userId, domesticated),
      eq(observations.alertIntroduced, true),
    ),
    columns: { taxonKey: true },
  });
  return new Set(rows.map((o) => o.taxonKey).filter((k): k is string => Boolean(k)));
}

async function taxonHasIntroducedAlert(
  userId: string,
  taxonKey: string,
  domesticated: boolean,
): Promise<boolean> {
  const row = await db.query.observations.findFirst({
    where: and(
      collectionSourceScope(userId, domesticated),
      eq(observations.taxonKey, taxonKey),
      eq(observations.alertIntroduced, true),
    ),
    columns: { id: true },
  });
  return Boolean(row);
}

type Card = { taxonKey: string; coverObservationId: string | null };

async function coversForEntries(userId: string, entries: Card[], domesticated: boolean) {
  const ids = entries.flatMap(e => e.coverObservationId ? [e.coverObservationId] : []);
  const rows = ids.length ? await db.query.observations.findMany({
    where: and(collectionSourceScope(userId, domesticated), inArray(observations.id, ids)),
    columns: { id: true, taxonKey: true, displayPath: true, acceptedTaxonomyJson: true, taxonomyJson: true },
  }) : [];
  const covers = new Map(rows.map(row => [row.id, row]));
  return (entry: Card) => {
    const cover = entry.coverObservationId ? covers.get(entry.coverObservationId) : null;
    if (!cover || cover.taxonKey !== entry.taxonKey) return { coverUrl: null, taxonomy: null };
    return { coverUrl: observationDisplayUrl(cover.displayPath), taxonomy: parseCollectionTaxonomy(cover) };
  };
}

async function wildCounts(userId: string) {
  const rows = await db
    .select({ key: observations.taxonKey, total: count() })
    .from(observations)
    .where(collectionSourceScope(userId, false))
    .groupBy(observations.taxonKey);
  return new Map(rows.map(row => [row.key, row.total]));
}

async function sightingsForTaxon(
  userId: string,
  taxonKey: string,
  domesticated: boolean,
) {
  const memberTrips = await listTripsForUser(userId);
  const tripTitle = new Map(memberTrips.map((trip) => [trip.id, trip.title]));
  const sightingRows = await db.query.observations.findMany({
    where: and(collectionSourceScope(userId, domesticated), eq(observations.taxonKey, taxonKey)),
    columns: {
      id: true, displayPath: true, tripId: true, capturedAt: true, settledAt: true, createdAt: true,
      taxonKey: true, scientificName: true, acceptedTaxonomyJson: true, breedZh: true,
    },
    orderBy: [desc(observations.settledAt), desc(observations.createdAt)],
  });
  return sightingRows.map((obs) => {
    const when = obs.capturedAt ?? obs.settledAt ?? obs.createdAt;
    return {
      observationId: obs.id,
      displayUrl: observationDisplayUrl(obs.displayPath),
      tripId: obs.tripId,
      tripTitle: tripTitle.get(obs.tripId) ?? "",
      occurredAt: when.toISOString(),
      breedZh: domesticated ? displayBreedLabel(collectionScientificName(obs), obs.breedZh) : null,
    };
  });
}

type PetPlateExtras = {
  sightingCount: number;
  faces: string[];
  breeds: Array<string | null>;
};

async function petPlateExtras(
  userId: string,
  rows: Card[],
): Promise<Map<string, PetPlateExtras>> {
  const out = new Map<string, PetPlateExtras>();
  const taxonKeys = [...new Set(rows.map((r) => r.taxonKey).filter(Boolean))];
  if (taxonKeys.length === 0) return out;

  const obs = await db.query.observations.findMany({
    where: and(collectionSourceScope(userId, true), inArray(observations.taxonKey, taxonKeys)),
    orderBy: [desc(observations.settledAt), desc(observations.createdAt)],
    columns: {
      id: true, taxonKey: true, displayPath: true, breedZh: true,
      scientificName: true, acceptedTaxonomyJson: true,
    },
  });
  const grouped = new Map<string, typeof obs>();
  for (const row of obs) {
    if (!row.taxonKey) continue;
    const list = grouped.get(row.taxonKey);
    if (list) list.push(row);
    else grouped.set(row.taxonKey, [row]);
  }

  for (const entry of rows) {
    const list = grouped.get(entry.taxonKey) ?? [];
    const faces: string[] = [];
    const seenFace = new Set<string>();
    const pushFace = (url: string | null | undefined) => {
      if (!url || seenFace.has(url) || faces.length >= 6) return;
      seenFace.add(url);
      faces.push(url);
    };
    const cover = entry.coverObservationId
      ? list.find((item) => item.id === entry.coverObservationId)
      : undefined;
    if (cover) pushFace(observationDisplayUrl(cover.displayPath));
    for (const item of list) pushFace(observationDisplayUrl(item.displayPath));

    const breeds: Array<string | null> = [];
    const seenBreed = new Set<string>();
    for (const item of list) {
      const label = displayBreedLabel(collectionScientificName(item), item.breedZh);
      const key = label ?? "";
      if (seenBreed.has(key)) continue;
      seenBreed.add(key);
      breeds.push(label);
    }

    out.set(entry.taxonKey, {
      sightingCount: Math.max(list.length, faces.length),
      faces,
      breeds,
    });
  }
  return out;
}

collectionRoutes.get("/", async (c) => {
  const user = c.get("user");
  await sanitizeUserCollection(user.id);
  const rows = await db.query.collectionEntries.findMany({
    where: eq(collectionEntries.userId, user.id),
    orderBy: [desc(collectionEntries.updatedAt)],
  });

  const alertedTaxa = await introducedTaxonKeys(user.id, false);
  const counts = rows.length ? await wildCounts(user.id) : new Map<string, number>();
  const coverFor = await coversForEntries(user.id, rows, false);
  const payload = rows.map(entry => {
    const { coverUrl, taxonomy } = coverFor(entry);
    return serializeCollectionEntry(entry, coverUrl, {
      sightingCount: counts.get(entry.taxonKey) ?? 0,
      alertIntroduced: alertedTaxa.has(entry.taxonKey),
      taxonomy,
    });
  });

  return c.json({ entries: payload, browseCatalogue: true });
});

collectionRoutes.get("/pets", async (c) => {
  const user = c.get("user");
  const { sanitizeUserPets } = await import("../services/pets.js");
  await sanitizeUserPets(user.id);
  const rows = await db.query.petCollectionEntries.findMany({
    where: eq(petCollectionEntries.userId, user.id),
    orderBy: [desc(petCollectionEntries.updatedAt)],
  });

  const alertedTaxa = await introducedTaxonKeys(user.id, true);
  const plates = await petPlateExtras(user.id, rows);
  const coverFor = await coversForEntries(user.id, rows, true);
  const payload = rows.map(entry => {
    const { coverUrl, taxonomy } = coverFor(entry);
    const plate = plates.get(entry.taxonKey);
    return serializePetCollectionEntry(entry, coverUrl, {
      taxonomy,
      alertIntroduced: alertedTaxa.has(entry.taxonKey),
      sightingCount: plate?.sightingCount ?? 0,
      faces: plate?.faces ?? (coverUrl ? [coverUrl] : []),
      breeds: plate?.breeds ?? [],
    });
  });

  return c.json({ entries: payload });
});

// Old bookmarks may now point to a merged card on either track. Never redirect across accounts.
async function replacement(userId: string, id: string, form: "O" | "D") {
  const mapping = await db.query.collectionRedirects.findFirst({
    where: and(eq(collectionRedirects.userId, userId), eq(collectionRedirects.oldId, id),
      eq(collectionRedirects.oldForm, form)),
  });
  if (!mapping) return null;
  const table = mapping.identity === "D" ? petCollectionEntries : collectionEntries;
  const [target] = await db.select({ id: table.id }).from(table)
    .where(and(eq(table.userId, userId), eq(table.taxonKey, mapping.taxonKey)));
  return target ? { id: target.id, identity: mapping.identity } : null;
}

collectionRoutes.get("/pets/:id", async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");
  const row = await db.query.petCollectionEntries.findFirst({
    where: and(eq(petCollectionEntries.id, id), eq(petCollectionEntries.userId, user.id)),
  });
  if (!row) {
    const redirect = await replacement(user.id, id, "D");
    if (redirect) return c.json({ redirect });
    const err = apiError("not found", 404);
    return c.json(err.body, err.status);
  }

  await rebuildPetTaxonForUser(user.id, row.taxonKey);
  const entry = await db.query.petCollectionEntries.findFirst({
    where: and(eq(petCollectionEntries.id, id), eq(petCollectionEntries.userId, user.id)),
  });
  if (!entry) {
    const err = apiError("not found", 404);
    return c.json(err.body, err.status);
  }

  const coverFor = await coversForEntries(user.id, [entry], true);
  const { coverUrl, taxonomy } = coverFor(entry);
  const sightings = await sightingsForTaxon(user.id, entry.taxonKey, true);
  return c.json({
    entry: serializePetCollectionEntry(entry, coverUrl, {
      taxonomy,
      sightingCount: sightings.length,
      alertIntroduced: await taxonHasIntroducedAlert(user.id, entry.taxonKey, true),
    }),
    sightings,
  });
});

collectionRoutes.get("/:id", async (c) => {
  const user = c.get("user");
  const id = c.req.param("id");
  const row = await db.query.collectionEntries.findFirst({
    where: and(eq(collectionEntries.id, id), eq(collectionEntries.userId, user.id)),
  });
  if (!row) {
    const redirect = await replacement(user.id, id, "O");
    if (redirect) return c.json({ redirect });
    const err = apiError("not found", 404);
    return c.json(err.body, err.status);
  }

  await rebuildCollectionTaxonForUser(user.id, row.taxonKey);
  const entry = await db.query.collectionEntries.findFirst({
    where: and(eq(collectionEntries.id, id), eq(collectionEntries.userId, user.id)),
  });
  if (!entry) {
    const err = apiError("not found", 404);
    return c.json(err.body, err.status);
  }

  const coverFor = await coversForEntries(user.id, [entry], false);
  const { coverUrl, taxonomy } = coverFor(entry);
  const sightings = await sightingsForTaxon(user.id, entry.taxonKey, false);
  return c.json({
    entry: serializeCollectionEntry(entry, coverUrl, {
      taxonomy,
      sightingCount: sightings.length,
      alertIntroduced: await taxonHasIntroducedAlert(user.id, entry.taxonKey, false),
    }),
    sightings,
  });
});
