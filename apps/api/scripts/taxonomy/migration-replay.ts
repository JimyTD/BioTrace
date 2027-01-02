/** Private shadow projection. No app db, service, model, filesystem or reward calls. */
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { normalizeAlternatives, normalizeIdentifyTaxonomy, normalizeSubjectKind } from "../../src/identify/types.js";
import type { Catalogue, Form } from "../../src/taxonomy/catalogue.js";
import { isTaxonId, parseCatalogTaxon, type CatalogTaxon } from "../../src/taxonomy/contract.js";
import { resolveIdentification, type OfflineObservation } from "../../src/taxonomy/identify.js";
import { rehearseCollection, type ArchivedObservation } from "../../src/taxonomy/replay.js";

type Photo = {
  id: string; userId: string; tripId: string; status: string;
  createdAt: number; capturedAt: number | null; settledAt: number | null; updatedAt: number;
  taxonKey: string | null; identity: Form; rarity: string | null; tier: string | null;
  scientific: string | null; common: string | null; rank: string | null;
  raw: string | null; accepted: string | null; subject: string | null; blocked: number;
  breedZh: string | null; domEvidence: string | null;
};
type Entry = {
  id: string; userId: string; taxonKey: string; identity: Form; rarity: string;
  coverObservationId: string | null; firstCollectedAt: number; updatedAt: number;
};
type Credit = {
  userId: string; tripId: string; observationId: string; taxonKey: string; active: number;
};
const key = (...parts: string[]) => JSON.stringify(parts);
const legacy = (p: Photo | Entry) => key(p.taxonKey!, p.identity);
const collectible = (p: Photo) => p.status === "settled" && p.tier !== "none" && !!p.taxonKey && !p.blocked;
const link = (p: Photo | Entry, userId = p.userId) => key(userId, legacy(p));
const text = (v: unknown) => typeof v === "string" ? v.trim() : "";

// Keep duplicate claims at the same rank: resolveIdentification intersects them,
// checks the full ancestor chain and respects the stored reliability ceiling.
function claims(json: string | null, vision = false) {
  const value = json ? JSON.parse(json) : {};
  if (!value || typeof value !== "object") throw new Error("Invalid taxonomy");
  const original = (vision && value._vision || {}) as Record<string, unknown>;
  const extra = Array.isArray(original.lineage) ? original.lineage : [];
  return { original, rows: normalizeIdentifyTaxonomy(value, extra).lineage ?? [] };
}

function prepare(p: Photo, catalogue: Catalogue): OfflineObservation | string {
  if (p.status !== "settled") return p.status;
  if (!collectible(p) || !p.taxonKey) return "not_collected";
  if (!p.rank) return "missing_rank";
  let raw, accepted;
  try {
    raw = claims(p.raw, true);
    accepted = claims(p.accepted);
  } catch {
    return "invalid_taxonomy";
  }
  const original = raw.original;
  const base = {
    finest_reliable_rank: p.rank, domesticated: p.identity === "D",
    breed_zh: p.breedZh, dom_evidence_zh: p.domEvidence,
    // Old collectible rows predate identify_subject_kind. Soft encounters never enter here.
    subject_kind: normalizeSubjectKind(p.subject ?? original.subject_kind ?? "living_organism"),
    eligibility: original.eligibility === "not_collectible" ? "not_collectible" : "collectible",
    subject_living: true, confidence_0_to_1: 0,
    blurb_zh: "", notes: "", habitat_zh: "", habit_zh: "", phenology_zh: "", ineligibility_reason_zh: "",
  } as const;
  // Mixed snapshots may already contain a reviewed decision. Never reopen the
  // choice against the original competing suggestions or guess across releases.
  if (isTaxonId(p.taxonKey)) {
    const bt = parseCatalogTaxon(p.accepted);
    if (!bt || bt.taxonId !== p.taxonKey || bt.identity !== p.identity || bt.version !== catalogue.version) {
      return "catalogue_conflict";
    }
    const path = catalogue.lineage(bt.taxonId);
    if (path.length !== bt.lineage.length || path.some((n,i) => n.taxonId !== bt.lineage[i].taxonId ||
        n.name !== bt.lineage[i].name || n.rank !== bt.lineage[i].rank || n.speciesId !== bt.lineage[i].speciesId)) {
      return "catalogue_conflict";
    }
    // Domain ancestors are validated by ID above. They cannot be used as
    // within-kingdom lookup claims (Eukaryota itself has no Animalia kingdom).
    const start = path.findIndex(n => n.rank === "kingdom");
    if (start < 0) return "missing_kingdom";
    return { ...base, scientific_name: bt.name, common_name_zh: "", finest_reliable_rank: bt.rank,
      taxonomy: path.slice(start).map(n => ({ rank: n.rank, name_la: n.name })) };
  }
  const taxonomy = [...raw.rows, ...accepted.rows];
  const kingdoms = taxonomy.filter(c => c.rank === "kingdom")
    .map(c => text(c.name_la || c.la || c.name || c.scientific_name)).filter(Boolean);
  if (new Set(kingdoms.map(c => c.toLowerCase())).size > 1) return "kingdom_conflict";
  if (!kingdoms.length) return "missing_kingdom";
  taxonomy.push({ rank: "kingdom", name_la: kingdoms[0] });
  // Old keys may be synonyms. They cannot override contrary evidence.
  if (p.taxonKey !== p.scientific) taxonomy.push({ rank: p.rank, name_la: p.taxonKey });
  return {
    ...base, taxonomy, scientific_name: p.scientific ?? "", common_name_zh: p.common ?? "",
    alternatives: normalizeAlternatives(original.alternatives), authority: text(original.authority) || undefined,
  };
}

function snapshot(db: DatabaseSync) {
  const users = db.prepare("SELECT id FROM users ORDER BY id").all().map(r => String(r.id));
  // Do not select upload paths, credentials, locations, free text, audit logs or provider responses.
  const photos = db.prepare(
    "SELECT id,user_id userId,trip_id tripId,status,created_at createdAt,captured_at capturedAt," +
    "settled_at settledAt,updated_at updatedAt,taxon_key taxonKey,rarity,settle_tier tier," +
    "CASE domesticated WHEN 1 THEN 'D' ELSE 'O' END identity,breed_zh breedZh,dom_evidence_zh domEvidence," +
    "scientific_name scientific,common_name common,finest_reliable_rank rank,taxonomy_json raw," +
    "accepted_taxonomy_json accepted,identify_subject_kind subject,error IS NOT NULL blocked " +
    "FROM observations ORDER BY id",
  ).all() as Photo[];
  const entries = (["O", "D"] as const).flatMap(identity => db.prepare(
    "SELECT id,user_id userId,taxon_key taxonKey,rarity,cover_observation_id coverObservationId," +
    "first_collected_at firstCollectedAt,updated_at updatedAt,? identity FROM " +
    (identity === "O" ? "collection_entries" : "pet_collection_entries") + " ORDER BY user_id,id",
  ).all(identity) as Entry[]);
  const credits = db.prepare(
    "SELECT c.user_id userId,c.trip_id tripId,c.observation_id observationId,c.taxon_key taxonKey," +
    "m.user_id IS NOT NULL active FROM shared_collection_credits c LEFT JOIN trip_members m " +
    "ON m.trip_id=c.trip_id AND m.user_id=c.user_id ORDER BY c.user_id,c.observation_id",
  ).all() as Credit[];
  return { users, photos, entries, credits };
}

/** Pending photos are priced separately. They must never enter the collection or the audit output. */
export async function pendingSelections(db: DatabaseSync, catalogue: Catalogue, gradeVersion: string) {
  const selections = new Map<string, { bt: CatalogTaxon; grade: string }>();
  for (const p of snapshot(db).photos) {
    if (p.status !== "pending_settle") continue;
    const evidence = prepare({ ...p, status: "settled" }, catalogue);
    if (typeof evidence === "string") throw new Error("Missing pending evidence");
    const result = await resolveIdentification(catalogue, evidence);
    if (result.status !== "resolved" || !result.card.grade || (isTaxonId(p.taxonKey) &&
        (p.taxonKey !== result.taxonId || p.identity !== result.identity))) {
      throw new Error("Unresolved pending identity");
    }
    selections.set(p.id, { bt: acceptedNode(catalogue, gradeVersion, result), grade: result.card.grade });
  }
  return selections;
}

type Resolved = Extract<Awaited<ReturnType<typeof resolveIdentification>>, { status: "resolved" }>;
function acceptedNode(catalogue: Catalogue, gradeVersion: string, r: Resolved): CatalogTaxon {
  return {
    version: catalogue.version, gradeVersion, taxonId: r.taxonId, speciesId: r.speciesId,
    identity: r.identity, rank: r.rank, name: r.name, displayName: r.displayName,
    lineage: r.lineage.map(({ taxonId, rank, name, speciesId }) => ({
      taxonId, rank, name, speciesId,
      displayName: taxonId === r.taxonId ? r.displayName :
        catalogue.displayName(taxonId, r.identity) || catalogue.displayName(taxonId) || name,
    })),
  };
}

// Form judgments are bound to one closed copy and cannot supply taxonomy, grades or rewards.
export function parseFormReview(value: unknown, digest: string): ReadonlyMap<string, Form> {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 2 ||
      !("sourceSha256" in value) || value.sourceSha256 !== digest ||
      !("forms" in value) || !Array.isArray(value.forms)) throw new Error("Review snapshot mismatch");
  const forms = new Map<string, Form>();
  for (const row of value.forms) {
    if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== "string" || !row[0] ||
        forms.has(row[0]) || (row[1] !== "O" && row[1] !== "D")) throw new Error("Invalid form review");
    forms.set(row[0], row[1]);
  }
  return forms;
}

export async function buildAudit(db: DatabaseSync, catalogue: Catalogue, gradeVersion: string,
                                 reviewedForms?: ReadonlyMap<string, Form>) {
  const { users, photos, entries, credits } = snapshot(db);
  if (reviewedForms) {
    const opened = photos.filter(p => collectible(p) && p.rarity != null);
    if (opened.length !== reviewedForms.size || opened.some(p => !reviewedForms.has(p.id))) {
      throw new Error("Review must cover exactly the collectible openings");
    }
  }
  const photoById = new Map(photos.map(p => [p.id, p]));
  const entryByKey = new Map(entries.map(e => [link(e), e]));
  const events: ArchivedObservation[] = [];
  const own = new Map<string, ArchivedObservation>();
  const skipped = new Map<string, string>();
  const sourcesByLink = new Map<string, Photo[]>();
  function remember(p: Photo, userId: string) {
    const id = link(p, userId);
    const sources = sourcesByLink.get(id) ?? [];
    sources.push(p);
    sourcesByLink.set(id, sources);
  }
  for (const p of photos) {
    if (collectible(p)) remember(p, p.userId);
    const identification = prepare(p, catalogue);
    if (typeof identification === "string") {
      skipped.set(p.id, identification);
      continue;
    }
    // Leave p.identity intact for historical keys, links, shared credits and cover preferences.
    const reviewed = reviewedForms?.get(p.id);
    if (reviewed) identification.domesticated = reviewed === "D";
    const event = {
      ownerId: p.userId, id: p.id, photoId: p.id, revision: p.updatedAt,
      observedAtMs: p.capturedAt ?? p.createdAt, historicalGrade: p.rarity, legacyKey: legacy(p),
      chosenCover: entryByKey.get(link(p))?.coverObservationId === p.id, identification,
    };
    events.push(event);
    own.set(p.id, event);
  }

  // For replay.ts ownerId denotes the collection holder. The photo uploader stays
  // on the immutable observations ledger. No grants inferred from membership alone.
  const shared = credits.map(c => {
    const p = photoById.get(c.observationId);
    const source = own.get(c.observationId);
    const reason = !p ? "missing_observation" : c.tripId !== p.tripId ? "trip_changed"
      : !c.active ? "left_trip" : c.userId === p.userId ? "own_credit"
      : !collectible(p) ? "not_collected" : null;
    if (!reason && p) remember(p, c.userId);
    if (!reason && source && p) {
      events.push({ ...source, ownerId: c.userId,
        chosenCover: entryByKey.get(link(p, c.userId))?.coverObservationId === p.id });
    }
    return { userId: c.userId, tripId: c.tripId, observationId: c.observationId,
      legacyKey: p?.status === "pending_settle" ? null : c.taxonKey, reason,
      rekeyed: !reason && c.taxonKey !== p?.taxonKey };
  });

  const replay = await rehearseCollection(catalogue, events);
  // Really replay every contribution twice, including shared sources. Hash the
  // whole projection (history, cards, covers, links, tree and pending grades).
  function* repeated() { yield* events; yield* events; }
  function digest(data: typeof replay) {
    const hash = createHash("sha256");
    for (const [field, value] of Object.entries(data)) {
      hash.update(field + "\n");
      for (const row of Array.isArray(value) ? value : [value]) hash.update(JSON.stringify(row) + "\n");
    }
    return hash.digest("hex");
  }
  const projectionSha256 = digest(replay);
  const second = await rehearseCollection(catalogue, repeated());
  const duplicateReplayAdded = second.history.length - replay.history.length;
  if (projectionSha256 !== digest(second) || duplicateReplayAdded !== 0 ||
      replay.history.length !== events.length || replay.rewardsIssued !== 0) {
    throw new Error("Non-idempotent migration");
  }

  const results = new Map(replay.history.map(({ row, result }) => [row.id, result]));
  for (const [id, form] of reviewedForms ?? []) {
    if (results.get(id)?.identity !== form) throw new Error("Reviewed form did not resolve");
  }
  const observations = photos.map(p => {
    const r = results.get(p.id);
    const opened = p.status === "settled" && p.tier !== "none" && p.rarity != null;
    const settled = p.status === "settled";
    const bt = r?.status === "resolved" ? acceptedNode(catalogue, gradeVersion, r) : null;
    if ((bt && !isTaxonId(bt.taxonId)) || (r && isTaxonId(p.taxonKey) &&
        (bt?.taxonId !== p.taxonKey || bt.identity !== p.identity))) {
      throw new Error("Unexpected change of existing catalogue identity");
    }
    return {
      id: p.id, ownerId: p.userId, tripId: p.tripId, status: p.status,
      capturedAt: p.capturedAt, createdAt: p.createdAt, settledAt: p.settledAt, updatedAt: p.updatedAt,
      legacyKey: settled ? p.taxonKey : null, legacyIdentity: settled ? p.identity : null,
      historicalGrade: opened ? p.rarity : null, tier: settled ? p.tier : null,
      breedZh: settled ? p.breedZh : null, reliableRank: settled ? p.rank : null,
      reason: r?.status === "resolved" ? r.method : r?.reason ?? skipped.get(p.id),
      evidence: r?.evidence.map(({ rank, ids }) => ({ rank, ids })), bt,
      grade: r?.card?.grade ?? null, gradeState: r?.card?.state ?? null,
    };
  });

  const byLegacy = new Map(replay.legacyTargets.map(l => [l.id, l.values]));
  const legacyCards = entries.map(e => {
    const targets = byLegacy.get(link(e)) ?? [];
    const sources = sourcesByLink.get(link(e)) ?? [];
    const archivedSources = sources.filter(p => results.get(p.id)?.status !== "resolved").map(p => p.id);
    const route = !targets.length ? "archive" : targets.length > 1 ? "split"
      : archivedSources.length ? "partial" : "redirect";
    return { ...e, targets, route, archivedSources,
      reason: !sources.length ? "no_active_source" : route,
      sourceRanks: [...new Set(sources.map(p => p.rank))],
    };
  });
  const reverse = new Map<string, Entry[]>();
  for (const e of legacyCards) for (const target of e.targets) {
    const from = reverse.get(target) ?? [];
    from.push(e);
    reverse.set(target, from);
  }
  const cards = replay.cards.map(c => {
    const id = key(c.ownerId, c.taxonId, c.identity);
    const from = reverse.get(id) ?? [];
    const ids = new Set(c.observations);
    // A split cannot carry its old cover across branches. For merged covers
    // keep the most recently updated valid preference; all originals remain above.
    const preferred = from.filter(e => e.coverObservationId && ids.has(e.coverObservationId))
      .sort((a,b) => b.updatedAt - a.updatedAt)[0];
    const coverObservationId = preferred?.coverObservationId ??
      c.observations.find(id => photoById.get(id)?.userId === c.ownerId) ?? c.coverPhotoId;
    if (ids.size !== c.observations.length || !ids.has(coverObservationId)) throw new Error("Invalid card sources");
    return {
      id, userId: c.ownerId, taxonId: c.taxonId, identity: c.identity, speciesId: c.speciesId,
      rank: results.get(c.observations[0])!.rank, grade: c.candidateGrade, firstSeenMs: c.firstSeenMs,
      coverObservationId, sources: c.observations, legacyIds: from.map(e => ({ id: e.id, identity: e.identity })),
      reason: !from.length ? "from_observations" : from.length > 1 ? "merge" : "mapped",
    };
  });
  const sharedSources = shared.map(c => ({ ...c,
    reason: c.reason ?? (results.get(c.observationId)?.status === "resolved" ? "mapped" : "unresolved"),
  }));
  const mappedShared = sharedSources.filter(s => s.reason === "mapped").length;
  const resolved = observations.filter(o => o.bt).length;
  const eligible = photos.filter(collectible).length;
  if (cards.reduce((n, c) => n + c.sources.length, 0) !== resolved + mappedShared) {
    throw new Error("Missing or duplicate observation sources");
  }
  // Two misplaced credits can balance numerically. Reconcile by owner, source and target.
  const expected = new Set(observations.filter(o => o.bt).map(o => key(o.ownerId, o.id)));
  const sharedKeys = sharedSources.filter(s => s.reason === "mapped").map(s => key(s.userId, s.observationId));
  for (const source of sharedKeys) expected.add(source);
  for (const c of cards) {
    for (const source of c.sources) {
      const r = results.get(source);
      if (!expected.delete(key(c.userId, source)) || r?.taxonId !== c.taxonId ||
          r.identity !== c.identity || r.card?.grade !== c.grade) throw new Error("Misdirected source");
    }
  }
  if (expected.size) throw new Error("Lost collection source");
  // The old tables do not have species IDs. Show old keys by evidenced rank
  // separately; a string count cannot establish biological species diversity.
  const counts = new Map(users.map(userId => [userId, {
    userId, photos: 0, historicalOpenings: 0, legacyCards: 0, directCards: 0,
    legacySpeciesKeys: new Set<string>(), legacySubspeciesKeys: new Set<string>(),
    species: new Set<string>(), subspecies: new Set<string>(), sharedBefore: 0, sharedAfter: 0,
  }]));
  for (const o of observations) {
    const u = counts.get(o.ownerId)!;
    u.photos++;
    if (o.historicalGrade !== null) u.historicalOpenings++;
  }
  for (const e of legacyCards) {
    const u = counts.get(e.userId)!;
    u.legacyCards++;
    for (const rank of e.sourceRanks) {
      if (/^(species|种)$/i.test(rank ?? "")) u.legacySpeciesKeys.add(e.taxonKey);
      if (/^(subspecies|亚种|ssp|subsp)$/i.test(rank ?? "")) u.legacySubspeciesKeys.add(e.taxonKey);
    }
  }
  for (const c of cards) {
    const u = counts.get(c.userId)!;
    u.directCards++;
    if (c.speciesId) u.species.add(c.speciesId);
    if (c.rank === "subspecies") u.subspecies.add(c.taxonId);
  }
  for (const s of sharedSources) {
    const u = counts.get(s.userId)!;
    u.sharedBefore++;
    if (s.reason === "mapped") u.sharedAfter++;
  }
  const byUser = [...counts.values()].map(u => ({
    ...u, legacySpeciesKeys: u.legacySpeciesKeys.size, legacySubspeciesKeys: u.legacySubspeciesKeys.size,
    species: u.species.size, subspecies: u.subspecies.size,
  }));
  if (byUser.reduce((n, u) => n + u.species, 0) !== replay.ownerSpeciesCount) {
    throw new Error("Species totals disagree");
  }
  const summary = {
    version: catalogue.version, gradeVersion, users: users.length, photos: observations.length,
    historicalOpenings: observations.filter(o => o.historicalGrade != null).length,
    rewardsIssued: replay.rewardsIssued, resolved, unresolved: eligible - resolved, skipped: photos.length - eligible,
    legacyCards: entries.length, directCards: cards.length, ownerSpecies: replay.ownerSpeciesCount,
    ownerSubspecies: byUser.reduce((n, u) => n + u.subspecies, 0),
    pendingGrade: replay.pendingGrade, sharedBefore: credits.length, sharedAfter: mappedShared,
    merged: cards.filter(c => c.reason === "merge").length,
    split: legacyCards.filter(e => e.route === "split").length,
    partial: legacyCards.filter(e => e.route === "partial").length,
    archived: legacyCards.filter(e => e.route === "archive").length,
    duplicateReplayAdded, projectionSha256,
  };
  return { summary, byUser, observations, legacyCards, cards, sharedSources };
}
