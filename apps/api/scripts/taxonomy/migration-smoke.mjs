// Node 24, from apps/api: node --import tsx scripts/taxonomy/migration-smoke.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { linkSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseCatalogTaxon } from "../../src/taxonomy/contract.ts";

// Use the app's actual migrations in memory. Never execute them on a file or load .env.
const mock = 'export const env = {databaseUrl:"file::memory:"}';
registerHooks({ resolve(specifier, context, next) {
  if (/\/env\.(js|ts)$/.test(specifier)) {
    return { url: "data:text/javascript," + encodeURIComponent(mock), shortCircuit: true };
  }
  return next(specifier, context);
} });
assert.equal((await import("../../src/env.js")).env.databaseUrl, "file::memory:");
const { db, migrate } = await import("../../src/db/index.ts");
await migrate();
const { rows } = await db.$client.execute(
  "SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND type IN ('table','index') AND name NOT LIKE 'sqlite_%' ORDER BY rowid",
);
db.$client.close();

const dir = mkdtempSync(join(tmpdir(), "biotrace-migration-"));
const copy = join(dir, "history.copy.sqlite");
const output = join(dir, "audit.json");
function seed() {
  const s = new DatabaseSync(copy);
  try {
    s.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON");
    for (const { sql } of rows) s.exec(sql);
    s.exec("BEGIN");
    for (const u of ["owner", "member", "left", "empty"]) {
      s.prepare("INSERT INTO users(id,email,password_hash,created_at) VALUES(?,?,?,1)").run(u,u+"@private.invalid","secret");
    }
    s.exec("INSERT INTO trips(id,user_id,title,created_at) VALUES('trip','owner','private title',1);" +
      "INSERT INTO trip_members VALUES('trip','owner',1),('trip','member',2)");
    const add = s.prepare("INSERT INTO observations(id,trip_id,user_id,status,display_path,original_path," +
      "created_at,captured_at,settled_at,updated_at,scientific_name,finest_reliable_rank,taxonomy_json," +
      "accepted_taxonomy_json,domesticated,breed_zh,taxon_key,rarity,settle_tier,identify_subject_kind,notes)" +
      " VALUES(?,'trip','owner',?,'private.jpg','private.raw',100,?,?,300,?,?,?,?,?,?,?,?,?,?,'private notes')");
    const photo = (id, name, o = {}) => add.run(id,o.status ?? "settled",o.time ?? 90,
      o.status ? null : 200, name, o.rank ?? "species", o.raw ?? JSON.stringify({ kingdom:o.kingdom ?? "Animalia" }),
      o.accepted ? JSON.stringify(o.accepted) : null, o.pet ? 1 : 0, o.pet ? "品种甲" : null,
      o.soft ? null : o.key ?? name, o.soft ? null : "LR", o.soft ? "none" : "full", o.soft ? "specimen" : null);
    photo("fly", "Ormosia formosana", {raw:"{}",accepted:{kingdom:{name_la:"Animalia"}}});
    photo("tree", "Ormosia formosana", {kingdom:"Plantae"});
    photo("no-proof", "Ormosia formosana", {raw:"{}"});
    photo("bad-kingdom", "Ormosia formosana", {accepted:{kingdom:"Plantae"}});
    photo("deer1", "Cervus albirostris", {time:5});
    photo("deer2", "Przewalskium albirostre", {time:45});
    photo("dog", "Canis lupus", {pet:true});
    photo("wolf", "Canis lupus");
    photo("indica", "Oryza sativa ssp. indica", {kingdom:"Plantae",rank:"亚种",key:"Oryza sativa"});
    photo("japonica", "Oryza sativa japonica", {kingdom:"Plantae",rank:"subspecies",key:"Oryza sativa"});
    // Lipotes has a reviewed grade from RC2 onward. Use a genuinely ungraded
    // member so this case still checks the absence of a fabricated fallback.
    photo("hold", "Amphialycus mayteni");
    photo("unknown", "Unknown missing");
    photo("broken", "Unknown missing", {raw:"{"});
    photo("coarse", "Panthera tigris", {rank:"属",raw:JSON.stringify({kingdom:"Animalia",genus:"Panthera",species:"Panthera tigris"})});
    photo("disputed", "Panthera tigris", {accepted:{kingdom:"Animalia",species:"Panthera leo"}});
    photo("soft", "Canis lupus", {soft:true});
    photo("pending", "private pending", {status:"pending_settle"});
    photo("failed", "Canis lupus", {status:"failed"});
    const card = s.prepare("INSERT INTO collection_entries(id,user_id,taxon_key,rarity,cover_observation_id," +
      "first_collected_at,updated_at) VALUES(?,?,?,'LR',?,200,?)");
    card.run("mixed","owner","Ormosia formosana","tree",5);
    card.run("old1","owner","Cervus albirostris","deer1",5);
    card.run("old2","owner","Przewalskium albirostre","deer2",8);
    card.run("shared","member","Ormosia formosana","fly",5);
    card.run("former","left","Canis lupus","wolf",5);
    card.run("wild","owner","Canis lupus","wolf",5);
    card.run("orphan","owner","Unknown missing","unknown",5);
    s.exec("INSERT INTO pet_collection_entries(id,user_id,taxon_key,rarity,cover_observation_id,lit_breed_ids_json," +
      "lit_free_breeds_json,unregistered_lit,first_collected_at,updated_at)" +
      " VALUES('pet','owner','Canis lupus','LR','dog','[]','[]',0,200,8)");
    const share = s.prepare("INSERT INTO shared_collection_credits(user_id,trip_id,observation_id,taxon_key) VALUES(?,'trip',?,?)");
    share.run("member","fly","Ormosia formosana");
    share.run("member","dog","Old identification");
    share.run("left","wolf","Canis lupus");
    s.exec("COMMIT");
  } finally {
    s.close();
  }
}

const entry = fileURLToPath(new URL("./migrate-shadow.ts",import.meta.url));
function run(input = copy, out = output, flags = ["--local-preview"], env = {}) {
  return spawnSync(process.execPath, ["--import","tsx",entry,...flags,"--copy",input,"--out",out],
    {encoding:"utf8",env:{...process.env,NODE_ENV:"test",...env}});
}
try {
  seed();
  const original = readFileSync(copy);
  assert.match(run(copy,output,[]).stderr,/Requires local/);
  assert.match(run(copy,output,undefined,{NODE_ENV:"production"}).stderr,/Requires local/);
  assert.match(run(copy,output,undefined,{DATABASE_URL:"file:"+copy}).stderr,/Configured database/);
  assert.match(run(copy,output,undefined,{DATABASE_URL:pathToFileURL(copy).href}).stderr,/Configured database/);
  assert.match(run(join(dir,"biotrace.db")).stderr,/absolute local/);
  assert.match(run("https://invalid.invalid/f.copy.sqlite").stderr,/absolute local/);
  assert.match(run("//invalid.invalid/f.copy.sqlite").stderr,/absolute local/);
  assert.match(run(copy,copy).stderr,/absolute local/);
  writeFileSync(copy+"-wal", "");
  assert.match(run().stderr,/sidecars/);
  rmSync(copy+"-wal");
  const hardlink = join(dir,"link.copy.sqlite");
  linkSync(copy,hardlink);
  assert.match(run(hardlink).stderr,/standalone/);
  rmSync(hardlink);
  assert.deepEqual(readdirSync(dir),["history.copy.sqlite"]);
  const result = run();
  assert.equal(result.status,0,result.stderr);
  const data = readFileSync(output,"utf8");
  const {summary,observations,cards,legacyCards,sharedSources,byUser} = JSON.parse(data);
  assert.deepEqual(JSON.parse(result.stdout),summary);
  assert.doesNotMatch(result.stdout + data, /private|secret|original_path|display_path|@/);
  assert.deepEqual(readFileSync(copy),original);
  assert.deepEqual(readdirSync(dir).sort(),["audit.json","history.copy.sqlite"]);
  assert.match(run().stderr,/already exists/);
  assert.equal(readFileSync(output,"utf8"),data);
  assert.equal(summary.users,4);
  assert.equal(byUser.find(u=>u.userId==="empty").photos,0);
  assert.equal(byUser.find(u=>u.userId==="member").species,2);
  assert.equal(byUser.find(u=>u.userId==="owner").species,6);
  assert.equal(byUser.find(u=>u.userId==="owner").subspecies,2);
  assert.equal(summary.photos,18);
  assert.deepEqual([summary.resolved,summary.unresolved,summary.skipped],[11,4,3]);
  assert.equal(summary.historicalOpenings,15);
  assert.equal(summary.rewardsIssued,0);
  assert.equal(summary.duplicateReplayAdded,0);
  assert.equal(summary.ownerSubspecies,2);
  assert.equal(summary.pendingGrade,1);
  assert.equal(summary.sharedBefore,3);
  assert.equal(summary.sharedAfter,2);
  assert.equal(summary.merged,1);
  assert.equal(summary.split,1);
  const obs = id => observations.find(o => o.id === id);
  const old = id => legacyCards.find(c => c.id === id);
  const card = (id,user="owner") => cards.find(c => c.userId === user && c.sources.includes(id));
  for (const o of observations) if (o.bt) assert.deepEqual(parseCatalogTaxon(JSON.stringify(o)),o.bt);
  assert.equal(old("mixed").targets.length,2);
  assert.deepEqual(old("mixed").archivedSources,["bad-kingdom","no-proof"]);
  assert.equal(card("tree").coverObservationId,"tree");
  assert.equal(card("fly").coverObservationId,"fly");
  assert.notEqual(obs("fly").bt.taxonId,obs("tree").bt.taxonId);
  assert.equal(obs("bad-kingdom").reason,"kingdom_conflict");
  assert.equal(obs("no-proof").bt,null);
  assert.equal(old("orphan").route,"archive");
  assert.equal(obs("broken").reason,"invalid_taxonomy");
  assert.deepEqual(old("old1").targets,old("old2").targets);
  assert.deepEqual(card("deer1").sources,["deer1","deer2"]);
  assert.equal(card("deer1").firstSeenMs,5);
  assert.equal(card("deer1").coverObservationId,"deer2");
  assert.equal(card("deer1").grade,"UR");
  assert.equal(obs("deer1").historicalGrade,"LR");
  assert.equal(obs("dog").bt.taxonId,obs("wolf").bt.taxonId);
  assert.equal(obs("dog").breedZh,"品种甲");
  assert.equal(card("dog").identity,"D");
  assert.equal(card("dog").grade,"N");
  assert.equal(card("wolf").identity,"O");
  assert.equal(card("wolf").grade,"UR");
  assert.equal(card("dog","member").identity,"D");
  assert.equal(obs("dog").ownerId,"owner");
  assert.equal(card("fly","member").id,old("shared").targets[0]);
  assert.equal(sharedSources.find(c=>c.observationId==="dog").rekeyed,true);
  assert.equal(sharedSources.find(c=>c.userId==="left").reason,"left_trip");
  assert.equal(old("former").route,"archive");
  assert.equal(card("wolf","left"),undefined);
  assert.equal(obs("indica").bt.speciesId,obs("japonica").bt.speciesId);
  assert.notEqual(card("indica").id,card("japonica").id);
  assert.equal(card("coarse").rank,"genus");
  assert.equal(obs("disputed").reason,"ancestor");
  assert.equal(card("hold").grade,null);
  for (const id of ["failed","soft","pending","unknown"]) assert.equal(card(id),undefined);
  assert.equal(obs("pending").historicalGrade,null);
  const again = join(dir,"again.json");
  const repeated = run(copy,again);
  assert.equal(repeated.status,0,repeated.stderr);
  assert.equal(readFileSync(again,"utf8"),data);

  // A new isolated fixture combines previously confirmed IDs, unresolved old
  // sources, a changed cover and a revoked share. Do not consult vision again.
  const mixed = join(dir,"second.copy.sqlite");
  writeFileSync(mixed,original,{flag:"wx"});
  const s = new DatabaseSync(mixed);
  try {
    const bt = obs("deer2").bt;
    s.prepare("UPDATE observations SET taxon_key=?,accepted_taxonomy_json=?,taxonomy_json=? WHERE id='deer2'")
      .run(bt.taxonId, JSON.stringify({bt}), JSON.stringify({kingdom:"Animalia",_vision:{alternatives:["Panthera leo"]}}));
    s.prepare("UPDATE collection_entries SET taxon_key=? WHERE id='old2'").run(bt.taxonId);
    s.exec("UPDATE collection_entries SET updated_at=999 WHERE id='old1';" +
      "UPDATE observations SET taxon_key='Canis lupus' WHERE id='broken';" +
      "DELETE FROM shared_collection_credits WHERE observation_id='dog'");
  } finally {
    s.close();
  }
  const other = join(dir,"mixed.json");
  const mixedRun = run(mixed,other);
  assert.equal(mixedRun.status,0,mixedRun.stderr);
  const revised = JSON.parse(readFileSync(other,"utf8"));
  assert.deepEqual(revised.observations.find(o=>o.id==="deer2").bt,obs("deer2").bt);
  assert.equal(revised.cards.find(c=>c.sources.includes("deer2")).coverObservationId,"deer1");
  assert.equal(revised.legacyCards.find(c=>c.id==="wild").route,"partial");
  assert.equal(revised.summary.sharedAfter,1);
  assert.equal(revised.cards.some(c=>c.userId==="member" && c.sources.includes("dog")),false);
  assert.equal(revised.summary.rewardsIssued,0);
  assert.equal(revised.summary.duplicateReplayAdded,0);
  const review=join(dir,"forms.json");
  const flags=["--local-preview","--review",review];
  const checkReview=value=>{
    writeFileSync(review,JSON.stringify(value));
    return run(copy,join(dir,"invalid-review.json"),flags);
  };
  const {sourceSha256}=JSON.parse(data);
  assert.match(checkReview({sourceSha256:"wrong",forms:[]}).stderr,/snapshot mismatch/);
  assert.match(checkReview({sourceSha256,forms:[["dog","D"],["dog","O"]]}).stderr,/Invalid form/);
  assert.match(checkReview({sourceSha256,forms:[["dog","D","LR"]]}).stderr,/Invalid form/);
  assert.match(checkReview({sourceSha256,forms:[["dog","LR"]]}).stderr,/Invalid form/);
  assert.match(checkReview({sourceSha256,forms:[["pending","D"]]}).stderr,/exactly the collectible/);
  assert.deepEqual(readFileSync(copy),original);
  console.log("OK migration rehearsal",summary);
} finally {
  rmSync(dir,{recursive:true,force:true});
}
