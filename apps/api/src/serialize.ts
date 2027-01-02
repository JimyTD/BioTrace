import { normalizeTaxonomy } from "./identify/types.js";
import type { CollectionEntry, Observation, PetCollectionEntry, Trip, User } from "./db/schema.js";
import { displayBreedLabel, petDisplayCommonName } from "./pets/breeds.js";
import { collectionScientificName, parseCatalogTaxon } from "./settle/taxon.js";
import { isTaxonId, type AcceptedTaxonomy, type CatalogTaxon } from "./taxonomy/contract.js";
import {
  lookupListed,
  statusTagsFrom,
  type StatusTag,
} from "./rarity/cn-status.js";
import { canonicalizeUserTheme } from "./theme-id.js";
import type { TripSummaryResolved } from "./trips/summary.js";

/** 仅公开版本、节点和父链。不能把解析证据、复判记录等随 JSON 透传。 */
function publicCatalogTaxon(bt: CatalogTaxon | null | undefined, key: string | null, domestic: boolean) {
  if (!bt || bt.taxonId !== key || bt.identity !== (domestic ? "D" : "O")) return null;
  const { version, gradeVersion, taxonId, speciesId, identity, rank, name, displayName } = bt;
  return {
    version, gradeVersion, taxonId, speciesId, identity, rank, name, displayName,
    lineage: bt.lineage.map(({ taxonId, rank, name, displayName, speciesId }) =>
      ({ taxonId, rank, name, displayName, speciesId })),
  };
}

function entryNames(entry: CollectionEntry | PetCollectionEntry, tax: AcceptedTaxonomy | null | undefined,
  domesticated: boolean) {
  const bt = publicCatalogTaxon(tax?.bt, entry.taxonKey, domesticated);
  const scientificName = bt?.name ?? (isTaxonId(entry.scientificName) ? null : entry.scientificName);
  const commonName = bt?.displayName || (isTaxonId(entry.commonName) ? null : entry.commonName);
  const petName = scientificName ?? (isTaxonId(entry.taxonKey) ? null : entry.taxonKey);
  const taxonomy: AcceptedTaxonomy | null = tax ? normalizeTaxonomy(tax) : null;
  if (taxonomy && bt) taxonomy.bt = bt;
  return {
    commonName: domesticated ? petDisplayCommonName(petName, commonName) : commonName,
    scientificName,
    taxonomy,
  };
}

function tagsForNames(
  input: {
    scientificName?: string | null;
    taxonKey?: string | null;
    commonName?: string | null;
    domesticated?: boolean | null;
    catalogTaxon?: CatalogTaxon | null;
  },
  introduced: boolean,
): StatusTag[] {
  const bt = input.catalogTaxon;
  const species = bt?.lineage.find(n => n.taxonId === bt.speciesId);
  const tags = statusTagsFrom(
    lookupListed({
      scientificName: bt?.name ?? input.scientificName,
      taxonKey: bt ? species?.name : collectionScientificName(input),
      label: bt?.displayName ?? input.commonName,
      domesticated: Boolean(input.domesticated),
    }),
    introduced,
  );
  if (input.domesticated) tags.push("domesticated");
  return tags;
}

export function serializeUser(user: User) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName ?? null,
    createdAt: user.createdAt.toISOString(),
    theme: canonicalizeUserTheme(user.theme),
  };
}

export type TripSerializeExtras = {
  coverDisplayUrl?: string | null;
  observationCount?: number;
  summary?: TripSummaryResolved | null;
  memberCount?: number;
  isAdmin?: boolean;
  /** Invite code only when requester is admin. */
  inviteCode?: string | null;
  allowJoin?: boolean;
};

export function serializeTrip(trip: Trip, extras?: TripSerializeExtras) {
  const summary = extras?.summary;
  return {
    id: trip.id,
    userId: trip.userId,
    title: trip.title,
    createdAt: trip.createdAt.toISOString(),
    metaManualEnabled: Boolean(trip.metaManualEnabled),
    manualDateText: trip.manualDateText ?? null,
    manualPlaceText: trip.manualPlaceText ?? null,
    coverDisplayUrl: extras?.coverDisplayUrl ?? null,
    observationCount: extras?.observationCount ?? 0,
    autoDateSummary: summary?.autoDateSummary ?? null,
    autoPlaceSummary: summary?.autoPlaceSummary ?? null,
    dateSummary: summary?.dateSummary ?? null,
    placeSummary: summary?.placeSummary ?? null,
    memberCount: extras?.memberCount ?? 1,
    isAdmin: extras?.isAdmin ?? false,
    allowJoin: Boolean(trip.allowJoin),
    inviteCode: extras?.inviteCode ?? null,
  };
}

export function observationDisplayUrl(displayPath: string) {
  return `/api/files/${displayPath.replace(/\\/g, "/")}`;
}

export function serializeObservation(
  obs: Observation,
  opts?: { redactPending?: boolean; uploaderName?: string | null },
) {
  const redact = opts?.redactPending !== false && obs.status === "pending_settle";
  const softEncounter = obs.error === "identify_soft_encounter";
  const catalogTaxon = redact ? null :
    publicCatalogTaxon(parseCatalogTaxon(obs.acceptedTaxonomyJson), obs.taxonKey, obs.domesticated);

  let taxonomy = null;
  if (!redact && obs.taxonomyJson) {
    try {
      taxonomy = normalizeTaxonomy(JSON.parse(obs.taxonomyJson));
    } catch {
      taxonomy = null;
    }
  }

  return {
    id: obs.id,
    tripId: obs.tripId,
    userId: obs.userId,
    status: obs.status,
    description: obs.description,
    capturedAt: obs.capturedAt ? obs.capturedAt.toISOString() : null,
    lat: obs.lat,
    lng: obs.lng,
    displayUrl: observationDisplayUrl(obs.displayPath),
    originalUrl: !redact && obs.originalPath ? observationDisplayUrl(obs.originalPath) : null,
    locationLabel: obs.locationLabel ?? null,
    commonName: redact ? null : obs.commonName,
    scientificName: redact ? null : obs.scientificName,
    finestReliableRank: redact ? null : obs.finestReliableRank,
    confidence: redact ? null : obs.confidence,
    taxonomy,
    catalogTaxon,
    blurb: redact ? null : obs.blurb,
    habitatZh: redact ? null : obs.habitatZh,
    habitZh: redact ? null : obs.habitZh,
    phenologyZh: redact ? null : obs.phenologyZh,
    notes: redact ? null : obs.notes,
    error: obs.error,
    settleTier: redact ? null : obs.settleTier,
    rarity: redact ? null : obs.rarity,
    countryCode: obs.countryCode,
    locationPrecise: obs.locationPrecise,
    alertIntroduced: redact ? false : Boolean(obs.alertIntroduced),
    tags: redact ? [] : tagsForNames({ ...obs, catalogTaxon }, Boolean(obs.alertIntroduced)),
    taxonKey: redact ? null : obs.taxonKey,
    identifyProvider: redact ? null : obs.identifyProvider ?? null,
    identifyModel: redact ? null : obs.identifyModel ?? null,
    identifyReason: !redact && (softEncounter || obs.error === "identify_keepsake")
      ? obs.identifyReason ?? null : null,
    domesticated: redact ? false : Boolean(obs.domesticated),
    breedZh:
      redact || !obs.domesticated ? null : displayBreedLabel(collectionScientificName(obs), obs.breedZh),
    domEvidenceZh: null,
    settledAt: obs.settledAt ? obs.settledAt.toISOString() : null,
    createdAt: obs.createdAt.toISOString(),
    updatedAt: obs.updatedAt.toISOString(),
    pendingReveal: obs.status === "pending_settle",
    uploaderName: opts?.uploaderName ?? null,
    /** 软档（影像/标本真生物）：已识别但不收集。前端据此出「未相遇」徽章。 */
    softEncounter,
  };
}

export function serializeCollectionEntry(
  entry: CollectionEntry,
  coverDisplayUrl?: string | null,
  opts?: {
    sightingCount?: number;
    alertIntroduced?: boolean;
    taxonomy?: AcceptedTaxonomy | null;
  },
) {
  const names = entryNames(entry, opts?.taxonomy, false);
  return {
    id: entry.id,
    taxonKey: entry.taxonKey,
    ...names,
    sightingCount: opts?.sightingCount,
    rarity: entry.rarity,
    /** 该种任意已结算观察曾命中引入警示（图鉴轻标；详情仍看单条观察）。 */
    alertIntroduced: Boolean(opts?.alertIntroduced),
    tags: tagsForNames({ ...entry, ...names, catalogTaxon: names.taxonomy?.bt }, Boolean(opts?.alertIntroduced)),
    coverObservationId: entry.coverObservationId,
    coverDisplayUrl: coverDisplayUrl ?? null,
    firstCollectedAt: entry.firstCollectedAt.toISOString(),
    updatedAt: entry.updatedAt.toISOString(),
  };
}

export function serializePetCollectionEntry(
  entry: PetCollectionEntry,
  coverDisplayUrl?: string | null,
  opts?: {
    taxonomy?: AcceptedTaxonomy | null;
    alertIntroduced?: boolean;
    sightingCount?: number;
    faces?: string[];
    breeds?: Array<string | null>;
  },
) {
  const names = entryNames(entry, opts?.taxonomy, true);
  return {
    id: entry.id,
    taxonKey: entry.taxonKey,
    ...names,
    rarity: entry.rarity,
    alertIntroduced: Boolean(opts?.alertIntroduced),
    tags: tagsForNames({ ...names, domesticated: true }, Boolean(opts?.alertIntroduced)),
    coverObservationId: entry.coverObservationId,
    coverDisplayUrl: coverDisplayUrl ?? null,
    firstCollectedAt: entry.firstCollectedAt.toISOString(),
    updatedAt: entry.updatedAt.toISOString(),
    sightingCount: opts?.sightingCount ?? 0,
    faces: opts?.faces ?? [],
    breeds: opts?.breeds ?? [],
  };
}
