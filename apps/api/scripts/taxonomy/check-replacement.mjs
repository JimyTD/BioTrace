// Offline integration with a reduced, anonymized snapshot and synthetic private fields.
// All writes are confined to a new random OS-temp directory. No credentials, uploads or network.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync, copyFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Hono } from "hono";
import { digest, localPath } from "./closed-copy.ts";
import { parseFormReview } from "./migration-replay.ts";
import { currentCatalogue, closeCatalogue } from "../../src/taxonomy/runtime.ts";

const src=localPath(process.argv[2],true), verdict=localPath(process.argv[3],"review");
const sourceSha256=await digest(src);
const forms=parseFormReview(JSON.parse(readFileSync(verdict,"utf8")),sourceSha256);
const temp=mkdtempSync(join(tmpdir(),"biotrace-fixed-check-"));
const file=name=>join(temp,name);
const copy=file("before.copy.sqlite"), output=file("after.copy.sqlite"), review=file("forms.json");
const entry=fileURLToPath(new URL("./replace-scores.ts",import.meta.url));
const config={databaseUrl:"file::memory:",databasePath:file("memory.db"),sessionSecret:crypto.randomUUID(),
  identifyMock:true,uploadDir:file("uploads"),sessionTtlMs:600000,cookieSecure:false,tiandituServerKey:"",dataDir:temp};
const fixture="data:text/javascript,"+encodeURIComponent("export const env="+JSON.stringify(config));
registerHooks({resolve(spec,ctx,next) {
  return /\/env\.(ts|js)$/.test(spec)?{url:fixture,shortCircuit:true}:next(spec,ctx);
}});
process.env.NODE_ENV="test";
const released=process.argv.includes("--released");
process.env.BIOTRACE_CATALOGUE_MODE=released?"fixed":"preview";
globalThis.fetch=async()=>{throw new Error("Unexpected HTTP call")};
const {db,migrate,checkCatalogueBinding}=await import("../../src/db/index.ts");
const {env}=await import("../../src/env.ts");
assert.equal(env.databaseUrl,"file::memory:");
const {catalogue,gradeVersion}=currentCatalogue();
const binding={version:catalogue.version,gradeVersion};
const run=(arg=review, dest=output, input=copy, mode=released?"--released":"--local-preview")=>
  spawnSync(process.execPath,["--import","tsx",entry,mode,"--copy",input,"--review",arg,"--out",dest],
    {encoding:"utf8",env:{...process.env,DATABASE_URL:"file::memory:"}});
function populate(schema) {
  const s=new DatabaseSync(copy);
  try {
    s.exec("PRAGMA user_version=4; PRAGMA foreign_keys=ON;");
    for (const {sql} of schema) s.exec(sql);
    s.prepare("ATTACH ? AS sample").run(pathToFileURL(src).href+"?mode=ro&immutable=1");
    // Require the reduced dataset, never a complete user DB.
    assert.equal(s.prepare("PRAGMA sample.table_info(users)").all().length,1);
    s.exec(`BEGIN;
      INSERT INTO users(id,email,password_hash,created_at) SELECT id,id||'@example.invalid','-',1 FROM sample.users;
      INSERT INTO trips(id,user_id,title,created_at,invite_code)
        SELECT trip_id,min(user_id),'fixture',1,trip_id FROM sample.trip_members GROUP BY trip_id;
      INSERT INTO trip_members SELECT trip_id,user_id,1 FROM sample.trip_members;
      INSERT INTO observations(id,user_id,trip_id,status,created_at,captured_at,settled_at,updated_at,
        taxon_key,rarity,settle_tier,domesticated,breed_zh,scientific_name,common_name,finest_reliable_rank,taxonomy_json,
        accepted_taxonomy_json,identify_subject_kind,error,dom_evidence_zh,display_path,original_path,notes,
        description,lat,lng,location_label,identify_model,identify_provider)
        SELECT id,user_id,trip_id,status,created_at,captured_at,settled_at,updated_at,taxon_key,rarity,settle_tier,
        domesticated,breed_zh,scientific_name,common_name,finest_reliable_rank,taxonomy_json,accepted_taxonomy_json,
        identify_subject_kind,error,dom_evidence_zh,id||'/display.jpg',id||'/original.jpg','vision evidence',
        'note',23,114,'fixture','vision-model','mock' FROM sample.observations;
      INSERT INTO shared_collection_credits(user_id,trip_id,observation_id,taxon_key)
        SELECT user_id,trip_id,observation_id,taxon_key FROM sample.shared_collection_credits;
      INSERT INTO collection_entries(id,user_id,taxon_key,rarity,cover_observation_id,first_collected_at,updated_at,
        scientific_name,common_name) SELECT * FROM sample.collection_entries;
      INSERT INTO pet_collection_entries(id,user_id,taxon_key,rarity,cover_observation_id,first_collected_at,updated_at,
        scientific_name,common_name,lit_breed_ids_json,lit_free_breeds_json,unregistered_lit)
        SELECT *,'[]','[]',0 FROM sample.pet_collection_entries;
      CREATE TABLE rarity_cache(cache_key TEXT PRIMARY KEY,rarity TEXT,items_json TEXT,reasons_json TEXT,model TEXT);
      INSERT INTO rarity_cache VALUES ('scale1|JP|A','LR','OLD_ANSWERS','OLD_REASONS','OLD_MODEL'),
        ('scale2|CN|B|dom','R','OLD_ANSWERS','OLD_REASONS','OLD_MODEL');
      INSERT INTO admin_audit_log VALUES('1','a','admin','rarity_cache.rescore','rarity_cache','test','OLD_ANSWERS',1,1),
       ('2','a','admin','observation.recompute_settle','observation','o','rarity=LR introduced=false',1,2),
       ('3','a','admin','observation.reidentify','observation','o','vision audit',1,3);
      COMMIT;`);
  } finally {s.close()}
}
try {
  await migrate();
  const ddl=(await db.$client.execute("SELECT sql FROM sqlite_master WHERE type IN ('table','index') AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid")).rows;
  populate(ddl);
  const before=await digest(copy);
  const bindEntry=fileURLToPath(new URL("./bind-review.ts",import.meta.url));
  const bind=(input,out)=>spawnSync(process.execPath,["--import","tsx",bindEntry,
    "--sample",src,"--review",verdict,"--copy",input,"--out",out],
    {encoding:"utf8",env:{...process.env,DATABASE_URL:"file::memory:"}});
  const proposed=bind(copy,review);
  assert.equal(proposed.status,0,proposed.stderr);
  assert.deepEqual(parseFormReview(JSON.parse(readFileSync(review,"utf8")),before),forms);
  // Change all temporary IDs, reverse their sort order, and check that form decisions
  // follow evidence. Mutate one claim afterwards to ensure it blocks a blind rebind.
  const changed=file("changed.copy.sqlite"), renumbered=file("rebound.json");
  copyFileSync(copy,changed);
  const changeIds=new DatabaseSync(changed);
  const mapping=new Map();
  try {
    changeIds.exec("PRAGMA foreign_keys=OFF; BEGIN");
    let number=forms.size;
    for(const id of forms.keys()){
      const next="new-"+String(number--).padStart(5,"0");
      mapping.set(next,forms.get(id));
      changeIds.prepare("UPDATE observations SET id=? WHERE id=?").run(next,id);
      changeIds.prepare("UPDATE shared_collection_credits SET observation_id=? WHERE observation_id=?").run(next,id);
      for(const table of ["collection_entries","pet_collection_entries"]) {
        changeIds.prepare("UPDATE "+table+" SET cover_observation_id=? WHERE cover_observation_id=?").run(next,id);
      }
    }
    changeIds.exec("COMMIT");
  } finally {changeIds.close()}
  const bound=bind(changed,renumbered);
  assert.equal(bound.status,0,bound.stderr);
  assert.deepEqual(parseFormReview(JSON.parse(readFileSync(renumbered,"utf8")),await digest(changed)),mapping);
  const changedName=new DatabaseSync(changed);
  try {changedName.exec("UPDATE observations SET scientific_name='Example changed' WHERE id='new-00001'");}
  finally {changedName.close()}
  const blocked=file("needs-review.json");
  assert.equal(bind(changed,blocked).status,2);
  const blockedData=JSON.parse(readFileSync(blocked,"utf8"));
  assert.ok(blockedData.needsReview.includes("new-00001"));
  const changedDigest=await digest(changed);
  assert.throws(()=>parseFormReview(blockedData,changedDigest),/snapshot mismatch/);
  assert.match(run(verdict).stderr,/snapshot mismatch/);
  assert.match(run(review,output,copy,released?"--local-preview":"--released").stderr,/mismatch|Unreleased/);
  assert.ok(!existsSync(output));
  const result=run();
  assert.equal(result.status,0,result.stderr);
  assert.equal(await digest(copy),before);
  assert.match(run().stderr,/already exists/);
  const report=JSON.parse(result.stdout);
  assert.equal(report.removedCacheRows,2);
  assert.equal(report.rewards,0);
  assert.equal(report.opened,forms.size);
  const converted=new DatabaseSync(output,{readOnly:true});
  const expected=new Map(), oldLinks=[];
  try {
    converted.prepare("ATTACH ? AS prior").run(pathToFileURL(copy).href+"?mode=ro&immutable=1");
    const core=`id,user_id,trip_id,status,created_at,updated_at,captured_at,settled_at,display_path,original_path,
      taxonomy_json,common_name,scientific_name,breed_zh,dom_evidence_zh,identify_subject_kind,notes,
      identify_provider,identify_model,description,lat,lng,location_label,error`;
    for(const [name,cols] of [["observations",core],["trips","*"],["users","*"],["trip_members","*"],
      ["shared_collection_credits","trip_id,user_id,observation_id"]]) {
      for (const [x,y] of [["main","prior"],["prior","main"]]) {
        assert.equal(converted.prepare("SELECT "+cols+" FROM "+x+"."+name+" EXCEPT SELECT "+cols+" FROM "+y+"."+name).get(),undefined);
      }
    }
    assert.equal(converted.prepare("SELECT count(*) n FROM main.admin_audit_log WHERE summary IS NOT NULL").get().n,1);
    assert.equal(converted.prepare("SELECT summary FROM main.admin_audit_log WHERE id='3'").get().summary,"vision audit");
    assert.equal(converted.prepare("SELECT 1 FROM main.sqlite_master WHERE name='rarity_cache'").get(),undefined);
    for(const marker of ["OLD_ANSWERS","OLD_REASONS","OLD_MODEL"])assert.equal(readFileSync(output).includes(marker),false);
    assert.equal(converted.prepare(`SELECT COUNT(*) n FROM observations o JOIN prior.observations p USING(id)
      WHERE o.rarity IS NOT NULL AND (json_extract(o.accepted_taxonomy_json,'$.btTrace.original.rank') IS NOT p.finest_reliable_rank
        OR json_extract(o.accepted_taxonomy_json,'$.btTrace.original.domesticated') IS NOT p.domesticated)`).get().n,0);
    for(const [table,form] of [["collection_entries","O"],["pet_collection_entries","D"]]) {
      for(const c of converted.prepare("SELECT * FROM main."+table).all()) {
        assert.equal(c.rarity,catalogue.inspectCard(c.taxon_key,form).grade);
        expected.set(JSON.stringify([c.user_id,form,c.id]),c);
      }
      for(const c of converted.prepare("SELECT * FROM prior."+table).all()) oldLinks.push({...c,form});
    }
  } finally {converted.close()}
  // Startup must block unmigrated snapshots without deleting any archived answers.
  await db.$client.execute("CREATE TABLE rarity_cache(cache_key TEXT)");
  await assert.rejects(migrate(binding),/offline conversion/);
  await db.$client.execute("DROP TABLE rarity_cache");
  await db.$client.execute({sql:"ATTACH ? AS ready",args:[output]});
  for(const name of ["users","trips","trip_members","observations","shared_collection_credits","collection_entries",
    "pet_collection_entries","collection_redirects","catalogue_binding"]) {
    await db.$client.execute("INSERT INTO main."+name+" SELECT * FROM ready."+name);
  }
  await db.$client.execute("DETACH ready");
  await assert.rejects(checkCatalogueBinding(binding.version,"bad-version"),/differ/);
  await migrate(binding);
  const {createSessionToken}=await import("../../src/auth.ts");
  const {collectionRoutes}=await import("../../src/routes/collection.ts");
  const {observationRoutes}=await import("../../src/routes/observations.ts");
  const app=new Hono().route("/c",collectionRoutes).route("/o",observationRoutes);
  const get=async(user,path,status=200)=>{
    const res=await app.request(path,{headers:{cookie:"bt_session="+createSessionToken(user)}});
    assert.equal(res.status,status);
    return res.json();
  };
  const users=(await db.$client.execute("SELECT id FROM users")).rows.map(r=>r.id);
  const path=form=>form==="D"?"/c/pets":"/c";
  const mapped = new Set();
  for(const u of users) {
    const result=await get(u,"/o?mapped=1");
    for(const photo of result.observations) {
      if(photo.status==="pending_settle") {
        assert.equal(photo.rarity,null);
        assert.ok(!photo.catalogTaxon);
      } else {
        assert.equal(photo.status,"settled");
        const bt=photo.catalogTaxon;
        assert.equal(photo.rarity,catalogue.inspectCard(bt.taxonId,bt.identity)?.grade);
      }
      mapped.add(photo.id);
    }
  }
  assert.equal(mapped.size,report.opened+report.pending);
  let sources=0, count=0, aliases=0;
  for(const u of users)for(const form of ["O","D"]) {
    const {entries}=await get(u,path(form));
    for(const c of entries) {
      const previous=expected.get(JSON.stringify([u,form,c.id]));
      assert.ok(previous);
      assert.equal(c.rarity,previous.rarity);
      assert.equal(c.taxonomy.bt.taxonId,previous.taxon_key);
      assert.equal(c.coverObservationId,previous.cover_observation_id);
      assert.equal(c.taxonomy.bt.identity,form);
      sources+=c.sightingCount;
      count++;
    }
  }
  assert.equal(count,report.cards);
  assert.equal(sources,report.opened+report.shared);
  for(const old of oldLinks) {
    let item=await get(old.user_id,path(old.form)+"/"+old.id);
    if(item.redirect) {
      aliases++;
      item=await get(old.user_id,path(item.redirect.identity)+"/"+item.redirect.id);
    }
    assert.ok(item.entry && item.sightings.some(s=>s.id===old.cover_observation_id || s.observationId===old.cover_observation_id));
  }
  assert.equal(aliases,report.redirects);
  const alias=(await db.$client.execute("SELECT * FROM collection_redirects LIMIT 1")).rows[0];
  if(alias) await get(users.find(u=>u!==alias.user_id),path(alias.old_form)+"/"+alias.old_id,404);
  // Corrupt only the in-memory fixture. A list rebuild must take the grade from
  // the active snapshot, even when every underlying opening has a stale value.
  await db.$client.execute("UPDATE observations SET rarity='INVALID' WHERE status='settled' AND rarity IS NOT NULL");
  for(const user of users)for(const form of ["O","D"]) {
    const {entries}=await get(user,path(form));
    for (const c of entries)assert.equal(c.rarity,expected.get(JSON.stringify([user,form,c.id])).rarity);
  }
  await db.$client.execute({sql:"ATTACH ? AS verified",args:[output]});
  await db.$client.execute("UPDATE main.observations SET rarity=(SELECT v.rarity FROM verified.observations v WHERE v.id=main.observations.id)");
  await db.$client.execute("DETACH verified");
  const pending=(await db.$client.execute("SELECT user_id,id FROM observations WHERE status='pending_settle'")).rows;
  for(const p of pending) {
    const {observation}=await get(p.user_id,"/o/"+p.id);
    assert.equal(observation.rarity,null);
    assert.ok(!observation.catalogTaxon);
  }
  assert.equal(pending.length,report.pending);
  // Fault after the transaction starts: a failed build must not publish even a partial file.
  const bad=file("invalid.copy.sqlite"), rejected=file("rejected.copy.sqlite");
  copyFileSync(copy,bad);
  const corrupt=new DatabaseSync(bad);
  corrupt.exec("ALTER TABLE rarity_cache RENAME TO archived_fixture; CREATE VIEW rarity_cache AS SELECT * FROM archived_fixture");
  corrupt.close();
  const badHash=await digest(bad);
  writeFileSync(file("bad.json"),JSON.stringify({sourceSha256:badHash,forms:[...forms]}));
  assert.match(run(file("bad.json"),rejected,bad).stderr,/view|VIEW/);
  assert.ok(!existsSync(rejected));
  assert.equal(await digest(bad),badHash);
  const restored=file("rollback.copy.sqlite");
  copyFileSync(copy,restored);
  assert.equal(await digest(restored),before);
  assert.equal(await digest(src),sourceSha256);
  console.log("OK offline replacement, app readback and restore", {...report,sources,mapped:mapped.size,oldLinks:oldLinks.length});
} finally {
  db.$client.close();
  closeCatalogue();
  rmSync(temp,{recursive:true,force:true,maxRetries:4});
}
