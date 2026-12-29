import { normalizeTaxonomy, type Taxonomy } from "./identify/types.js";
import type { CollectionEntry, Observation, PetCollectionEntry, Trip, User } from "./db/schema.js";
import { displayBreedLabel, petDisplayCommonName } from "./pets/breeds.js";
import {
  EMPTY_CN_STATUS,
  isListJurisdiction,
  lookupListed,
  statusTagsFrom,
  type StatusTag,
} from "./rarity/cn-status.js";
import { canonicalizeUserTheme } from "./theme-id.js";
import type { TripSummaryResolved } from "./trips/summary.js";

function tagsForNames(
  input: {
    scientificName?: string | null;
    taxonKey?: string | null;
    commonName?: string | null;
    domesticated?: boolean | null;
    /**
     * 判定所用国别。单条观察传自身 countryCode；
     * 图鉴页传「该物种是否在国内拍过」导出的布尔，不可直接传聚合国别。
     */
    listJurisdiction?: boolean;
  },
  introduced: boolean,
): StatusTag[] {
  const tags = statusTagsFrom(
    input.domesticated || input.listJurisdiction === false
      ? EMPTY_CN_STATUS
      : lookupListed({
          scientificName: input.scientificName,
          taxonKey: input.taxonKey,
          label: input.commonName,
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
    /** 原图 URL（相册高清）；旧数据可能没有 */
    originalUrl: obs.originalPath ? observationDisplayUrl(obs.originalPath) : null,
    locationLabel: obs.locationLabel ?? null,
    commonName: redact ? null : obs.commonName,
    scientificName: redact ? null : obs.scientificName,
    finestReliableRank: redact ? null : obs.finestReliableRank,
    confidence: redact ? null : obs.confidence,
    taxonomy,
    blurb: redact ? null : obs.blurb,
    habitatZh: redact ? null : obs.habitatZh,
    habitZh: redact ? null : obs.habitZh,
    phenologyZh: redact ? null : obs.phenologyZh,
    notes: redact ? null : obs.notes,
    error: obs.error,
    settleTier: obs.settleTier,
    rarity: redact ? null : obs.rarity,
    countryCode: obs.countryCode,
    locationPrecise: obs.locationPrecise,
    alertIntroduced: redact ? false : Boolean(obs.alertIntroduced),
    tags: redact
      ? []
      : tagsForNames(
          { ...obs, listJurisdiction: isListJurisdiction(obs.countryCode) },
          Boolean(obs.alertIntroduced),
        ),
    taxonKey: redact ? null : obs.taxonKey,
    identifyProvider: redact ? null : obs.identifyProvider ?? null,
    identifyModel: redact ? null : obs.identifyModel ?? null,
    identifyReason: redact ? null : obs.identifyReason ?? null,
    domesticated: redact ? false : Boolean(obs.domesticated),
    breedZh:
      redact || !obs.domesticated ? null : displayBreedLabel(obs.taxonKey, obs.breedZh),
    domEvidenceZh: redact ? null : obs.domEvidenceZh ?? null,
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
    taxonomy?: Taxonomy | null;
    /** 该物种是否在中国境内拍过；false 时不套中国名录。缺省视为拍过。 */
    listJurisdiction?: boolean;
  },
) {
  return {
    id: entry.id,
    taxonKey: entry.taxonKey,
    commonName: entry.commonName,
    sightingCount: opts?.sightingCount,
    scientificName: entry.scientificName,
    rarity: entry.rarity,
    /** 该种任意已结算观察曾命中引入警示（图鉴轻标；详情仍看单条观察）。 */
    alertIntroduced: Boolean(opts?.alertIntroduced),
    tags: tagsForNames(
      { ...entry, listJurisdiction: opts?.listJurisdiction },
      Boolean(opts?.alertIntroduced),
    ),
    coverObservationId: entry.coverObservationId,
    coverDisplayUrl: coverDisplayUrl ?? null,
    firstCollectedAt: entry.firstCollectedAt.toISOString(),
    updatedAt: entry.updatedAt.toISOString(),
    taxonomy: opts?.taxonomy ?? null,
  };
}

export function serializePetCollectionEntry(
  entry: PetCollectionEntry,
  coverDisplayUrl?: string | null,
  opts?: {
    taxonomy?: Taxonomy | null;
    alertIntroduced?: boolean;
    sightingCount?: number;
    faces?: string[];
    breeds?: Array<string | null>;
  },
) {
  return {
    id: entry.id,
    taxonKey: entry.taxonKey,
    commonName: petDisplayCommonName(entry.taxonKey, entry.commonName),
    scientificName: entry.scientificName,
    rarity: entry.rarity,
    alertIntroduced: Boolean(opts?.alertIntroduced),
    tags: tagsForNames({ ...entry, domesticated: true }, Boolean(opts?.alertIntroduced)),
    coverObservationId: entry.coverObservationId,
    coverDisplayUrl: coverDisplayUrl ?? null,
    firstCollectedAt: entry.firstCollectedAt.toISOString(),
    updatedAt: entry.updatedAt.toISOString(),
    taxonomy: opts?.taxonomy ?? null,
    sightingCount: opts?.sightingCount ?? 0,
    faces: opts?.faces ?? [],
    breeds: opts?.breeds ?? [],
  };
}
