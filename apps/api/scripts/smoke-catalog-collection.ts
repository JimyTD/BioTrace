/** Node 24 · node --import tsx scripts/smoke-catalog-collection.ts（仅进程内 SQLite 与 Hono）。 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { MockAgent, setGlobalDispatcher } from "undici";
import { t } from "@biotrace/messages";
import type { CatalogTaxon } from "../src/taxonomy/contract.js";

const agent = new MockAgent();
agent.disableNetConnect();
setGlobalDispatcher(agent);
const stubs = new Map([
  ["/taxonomy/runtime.js", 'export const currentCatalogue=()=>({catalogue:{version:"test",inspectCard:(id,form)=>({grade:form==="D"?"N":"UR"})},gradeVersion:"fixed"})'],
  ["/env.js", `export const env = {
    databaseUrl: "file::memory:", sessionSecret: "offline", sessionTtlMs: 60000,
    uploadDir: "virtual", gbifEnabled: false, tiandituServerKey: "", identifyDailyLimit: 0
  }`],
  ["/jobs/identify.js", "export function enqueueIdentify() {}"],
  ["/services/observationFiles.js", "export async function removeObservationFiles() {}"],
]);
registerHooks({
  resolve(specifier, context, next) {
    for (const [suffix, code] of stubs) {
      if (specifier.endsWith(suffix)) {
        return { url: "data:text/javascript," + encodeURIComponent(code), shortCircuit: true };
      }
    }
    return next(specifier, context);
  },
});
const { env } = await import("../src/env.js");
assert.equal(env.databaseUrl, "file::memory:");
const { db, migrate } = await import("../src/db/index.js");
const { users, trips, tripMembers, observations, sharedCollectionCredits, collectionEntries,
  petCollectionEntries } = await import("../src/db/schema.js");
const { createSessionToken } = await import("../src/auth.js");
const { collectionRoutes } = await import("../src/routes/collection.js");
const { observationRoutes } = await import("../src/routes/observations.js");
const { tripRoutes } = await import("../src/routes/trips.js");
const { leaveTrip } = await import("../src/services/trip-share.js");
const { grantSharedProgressToAllMembers } = await import("../src/services/shared-progress.js");
const { emptyTaxonomy } = await import("../src/identify/types.js");
const app = new Hono().route("/observations", observationRoutes).route("/collection", collectionRoutes)
  .route("/trips", tripRoutes);
await migrate();

const now = new Date();
const tripId = "trip";
for (const id of ["owner", "friend", "other"]) {
  await db.insert(users).values({ id, email: id + "@test.invalid", passwordHash: "-", createdAt: now });
}
await db.insert(trips).values({ id: tripId, title: "test", userId: "owner", createdAt: now });
for (const userId of ["owner", "friend"]) {
  await db.insert(tripMembers).values({ tripId, userId, joinedAt: now });
}

const idFor = (n: number) => "bt_" + n.toString(16).padStart(24, "0");
const wolfId = idFor(2);
function identity(domestic: boolean, sub = false) {
  const kingdom = { taxonId: idFor(1), name: "Animalia", rank: "kingdom", displayName: "动物界", speciesId: null };
  const species = { taxonId: wolfId, speciesId: wolfId, name: "Canis lupus",
    rank: "species", displayName: domestic ? "家犬" : "狼" };
  const leaf = sub ? { ...species, taxonId: idFor(3), rank: "subspecies",
    name: "Canis lupus lupus", displayName: "指名亚种" } : species;
  const bt: CatalogTaxon = {
    ...leaf, version: "test", gradeVersion: "fixed", identity: domestic ? "D" : "O",
    lineage: sub ? [kingdom, species, leaf] : [kingdom, species],
  };
  return {
    taxonKey: bt.taxonId, domesticated: domestic, rarity: domestic ? "N" : "UR",
    breedZh: domestic ? "金毛" : null,
    acceptedTaxonomyJson: JSON.stringify({
      ...emptyTaxonomy(), kingdom: "Animalia", species: species.name,
      bt: { ...bt, review: "PRIVATE", lineage: bt.lineage.map(n => ({ ...n, debug: "PRIVATE" })) },
      btTrace: { evidence: "PRIVATE" },
    }),
  };
}
async function seed(id: string, domestic: boolean, userId = "owner", sub = false) {
  await db.insert(observations).values({
    id, tripId, userId, status: "pending_settle", displayPath: id + "/display.jpg",
    originalPath: id + "/original.jpg", domEvidenceZh: "PRIVATE", identifyReason: "PRIVATE",
    scientificName: "Unresolved alias", commonName: "旧名", finestReliableRank: "genus",
    taxonomyJson: JSON.stringify({ species: "Unresolved alias", _vision: "PRIVATE", bt: "PRIVATE" }),
    lat: 39.9, lng: 116.4, createdAt: now, updatedAt: now, settleTier: "full", ...identity(domestic, sub),
  });
}
async function request(path: string, userId = "friend", method = "GET", data?: object, expected = 200) {
  const response = await app.request(path, {
    method, headers: { cookie: "bt_session=" + createSessionToken(userId), "Content-Type": "application/json" },
    body: data && JSON.stringify(data),
  });
  const text = await response.text();
  assert.equal(response.status, expected, path + " " + text);
  assert.doesNotMatch(text, /PRIVATE|btTrace|_vision|acceptedTaxonomyJson|originalPath/);
  return JSON.parse(text);
}
async function settle(id: string) {
  return (await request("/observations/" + id + "/settle", "friend", "POST")).observation;
}

await seed("dog", true);
await seed("wolf", false);
await request("/observations/dog", "other", "GET", undefined, 404);
const sealed = (await request("/observations?mapped=1")).observations;
assert.equal(sealed.length, 2);
for (const obs of sealed) {
  assert.equal(obs.catalogTaxon, null);
  assert.equal(obs.originalUrl, null);
  assert.equal(obs.taxonKey, null);
  assert.equal(obs.rarity, null);
  assert.equal(obs.breedZh, null);
  assert.deepEqual(obs.tags, []);
}
const preview = (await request("/observations/dog?forSettle=1")).observation;
assert.equal(preview.catalogTaxon.identity, "D");
const dog = await settle("dog");
assert.ok(dog.originalUrl?.endsWith("/dog/original.jpg"));
assert.equal(dog.scientificName, "Unresolved alias");
assert.equal(dog.taxonomy.species.name_la, dog.scientificName);
assert.equal(dog.catalogTaxon.name, "Canis lupus");
assert.equal(dog.catalogTaxon.identity, "D");
assert.equal(dog.breedZh, "金毛寻回犬");
assert.deepEqual(dog.tags, ["domesticated"]);
await request("/observations/dog/settle", "owner", "POST", undefined, 400);
const claims = await Promise.all(["owner", "friend"].map(userId =>
  app.request("/observations/wolf/settle", {
    method: "POST", headers: { cookie: "bt_session=" + createSessionToken(userId) },
  })));
assert.deepEqual(claims.map(r => r.status).sort(), [200, 400]);
const wolf = (await request("/observations/wolf")).observation;
assert.deepEqual(wolf.tags, ["class_ii"]);
assert.equal(wolf.catalogTaxon.taxonId, dog.taxonKey);
const [row] = await db.select().from(observations).where(eq(observations.id, "wolf"));
await grantSharedProgressToAllMembers(row);
assert.equal((await db.select().from(sharedCollectionCredits)).length, 2);
await db.delete(collectionEntries).where(eq(collectionEntries.userId, "friend"));
await db.delete(petCollectionEntries).where(eq(petCollectionEntries.userId, "owner"));
await Promise.all([request("/collection"), request("/collection"), request("/collection/pets", "owner")]);
assert.equal((await db.select().from(collectionEntries)).length, 2);
assert.equal((await db.select().from(petCollectionEntries)).length, 2);

const jp = { lat: 33.5904, lng: 130.4017 };
const moved = (await request("/observations/wolf/location", "owner", "PATCH", jp)).observation;
assert.equal(moved.rarity, "UR");
assert.equal(moved.taxonKey, wolfId);
assert.deepEqual(moved.tags, ["class_ii", "introduced"]);
const mapped = (await request("/observations?mapped=1")).observations;
assert.deepEqual(mapped.map((o: typeof dog) => o.catalogTaxon.identity).sort(), ["D", "O"]);
for (const userId of ["owner", "friend"]) {
  const [wild] = (await request("/collection", userId)).entries;
  const [pet] = (await request("/collection/pets", userId)).entries;
  assert.equal(wild.taxonKey, pet.taxonKey);
  assert.equal(wild.commonName, "狼");
  assert.equal(wild.scientificName, "Canis lupus");
  assert.equal(pet.scientificName, wild.scientificName);
  assert.equal(pet.commonName, "家犬");
  assert.deepEqual(pet.breeds, ["金毛寻回犬"]);
  assert.deepEqual(pet.tags, ["domesticated"]);
  assert.deepEqual(wild.tags, moved.tags);
  assert.equal(wild.sightingCount, 1);
  assert.equal(pet.sightingCount, 1);
  assert.deepEqual(wild.taxonomy.bt, wolf.catalogTaxon);
  assert.deepEqual(pet.taxonomy.bt, dog.catalogTaxon);
  const detail = await request("/collection/pets/" + pet.id, userId);
  assert.deepEqual(detail.entry.taxonomy.bt, dog.catalogTaxon);
  assert.equal(detail.sightings[0].breedZh, dog.breedZh);
  assert.equal((await request("/collection/" + wild.id, userId)).sightings[0].observationId, "wolf");
}
console.log("PASS 真实开包、共享、ID 双身份、品种、图鉴、地图补标、保护豁免与脱敏");

// 重算可直接覆盖同一观察，先原节点换身份，再换节点，贡献必须跟着观察移动。
for (const next of [identity(false), identity(false, true), identity(true)]) {
  const [changed] = await db.update(observations).set(next).where(eq(observations.id, "dog")).returning();
  await grantSharedProgressToAllMembers(changed);
  const credits = await db.select().from(sharedCollectionCredits).where(eq(sharedCollectionCredits.observationId, "dog"));
  assert.equal(credits.length, 1);
  assert.equal(credits[0].taxonKey, next.taxonKey);
  assert.equal((await db.select().from(petCollectionEntries)).length, next.domesticated ? 2 : 0);
  assert.equal((await db.select().from(collectionEntries)).length, next.taxonKey === wolfId ? 2 : 4);
}

await request("/observations/dog/reidentify", "owner", "POST", { description: "correct" });
assert.equal((await db.select().from(petCollectionEntries)).length, 0);
assert.equal((await db.select().from(collectionEntries)).length, 2);
await db.update(observations).set({ status: "pending_settle", ...identity(false, true) })
  .where(eq(observations.id, "dog"));
const sub = await settle("dog");
assert.equal(sub.catalogTaxon.speciesId, wolfId);
assert.equal(sub.catalogTaxon.rank, "subspecies");
assert.deepEqual(sub.tags, ["class_ii"]);
assert.equal((await request("/collection")).entries.length, 2);
await seed("friendWolf", false, "friend");
await settle("friendWolf");
const before = (await request("/collection", "owner")).entries.find((e: typeof wolf) => e.taxonKey === wolfId);
assert.equal(before.coverObservationId, "wolf");
assert.equal(before.sightingCount, 2);
await request("/observations/wolf", "owner", "DELETE");
const after = (await request("/collection/" + before.id, "owner")).entry;
assert.equal(after.coverObservationId, "friendWolf");
assert.equal(after.sightingCount, 1);
assert.deepEqual(after.tags, ["class_ii"]);
await leaveTrip(tripId, "friend");
assert.deepEqual((await request("/collection", "owner")).entries.map((e: typeof wolf) => e.taxonKey), [idFor(3)]);
assert.deepEqual((await request("/collection")).entries.map((e: typeof wolf) => e.taxonKey), [wolfId]);
assert.equal((await db.select().from(sharedCollectionCredits)).length, 0);
assert.equal((await request("/observations?mapped=1", "owner")).observations.length, 1);
await request("/observations/friendWolf", "owner", "GET", undefined, 404);
assert.equal((await db.$client.execute("SELECT 1 FROM sqlite_master WHERE name='rarity_cache'")).rows.length, 0);
console.log("PASS 重识别、种和亚种独立、删除保留共享封面、离团双向回收、未触发判档");

await seed("missing", false);
await db.update(observations).set({ domesticated: true }).where(eq(observations.id, "missing"));
await request("/observations/missing/settle", "owner", "POST", undefined, 400);
await db.update(observations).set({ domesticated: false }).where(eq(observations.id, "missing"));
await db.update(observations).set({ rarity: null }).where(eq(observations.id, "missing"));
await request("/observations/missing/settle", "owner", "POST", undefined, 400);
await db.update(observations).set({ status: "settled" }).where(eq(observations.id, "missing"));
assert.equal((await request("/collection", "owner")).entries.length, 1);
assert.equal((await request("/observations?mapped=1", "owner")).observations.length, 1);
assert.equal((await request("/observations/missing", "owner")).observation.id, "missing");
for (const id of ["second", "third"]) {
  await seed(id, true);
  await request("/observations/" + id + "/settle", "owner", "POST");
}
assert.equal((await request("/collection/pets", "owner")).entries[0].sightingCount, 2);
await request("/trips/" + tripId, "owner", "DELETE", { confirmPhrase: t("trips.deleteConfirmPhrase") });
assert.equal((await db.select().from(petCollectionEntries)).length, 0);
assert.equal((await db.select().from(collectionEntries)).length, 1);
assert.equal((await db.select().from(collectionEntries))[0].userId, "friend");
console.log("PASS 并发开包和漏卡修复、缺档不发卡、同旅途多张同卡批量撤销");
