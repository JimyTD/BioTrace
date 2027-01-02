/** Offline, copy-to-new-file conversion. Never open the source for writing or replace a live database.
 * The caller keeps the unchanged source as the rollback point. No model, network, dotenv or user service imports.
 */
import { randomUUID } from "node:crypto";
import { chmodSync, closeSync, copyFileSync, constants, fsyncSync, linkSync, openSync, readFileSync, unlinkSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { localPath, digest } from "./closed-copy.js";
import { buildAudit, parseFormReview, pendingSelections } from "./migration-replay.js";
import { bindingDDL } from "../../src/taxonomy/binding.js";
import { parseCatalogTaxon, type CatalogTaxon } from "../../src/taxonomy/contract.js";
import { normalizeTaxonomy } from "../../src/identify/types.js";
import { catalogueTier } from "../../src/taxonomy/tier.js";
import { currentCatalogue, closeCatalogue, type CatalogueHandle } from "../../src/taxonomy/runtime.js";

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
const tables = { O: "collection_entries", D: "pet_collection_entries" } as const;
type Audit = Awaited<ReturnType<typeof buildAudit>>;
type Selection = { bt: CatalogTaxon; grade: string };

function exists(db: DatabaseSync, name: string) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
}
function integrity(db: DatabaseSync) {
  check(db.prepare("PRAGMA integrity_check").get()?.integrity_check === "ok" &&
    !db.prepare("PRAGMA foreign_key_check").get(), "Damaged copy or broken references");
}
function accepted(bt: CatalogTaxon, original: { rank: string | null; domesticated: boolean }) {
  const names = Object.fromEntries(bt.lineage.map(n => [n.rank, {
    name_la: n.name, name_zh: n.displayName === n.name ? null : n.displayName,
  }]));
  const json = JSON.stringify({ ...normalizeTaxonomy(names), bt, btTrace: { original } });
  check(parseCatalogTaxon(json)?.taxonId === bt.taxonId, "Invalid lineage");
  return json;
}
function scrub(db: DatabaseSync) {
  const cached = exists(db,"rarity_cache") ? db.prepare("SELECT count(*) n FROM rarity_cache").get()!.n : 0;
  db.exec("DROP TABLE IF EXISTS rarity_cache");
  if (exists(db,"admin_audit_log")) {
    // Preserve administrative events, never old keys, grades, answers or model details.
    db.exec(`UPDATE admin_audit_log SET summary=NULL, target_id=NULL
      WHERE target_type='rarity_cache' OR action GLOB 'rarity_cache.*';
      UPDATE admin_audit_log SET summary=NULL
      WHERE action='observation.recompute_settle' AND summary LIKE '%rarity=%'`);
  }
  return cached;
}

function apply(db: DatabaseSync, handle: CatalogueHandle, audit: Audit, pending: Map<string,Selection>) {
  const {catalogue, gradeVersion} = handle;
  const {observations, legacyCards, cards, sharedSources, summary} = audit;
  check(!summary.unresolved && !summary.pendingGrade && !summary.archived && !summary.split &&
    !summary.partial && !summary.duplicateReplayAdded && !summary.rewardsIssued &&
    summary.sharedBefore === summary.sharedAfter && summary.historicalOpenings === summary.resolved,
    "Resolve missing, split or disputed cards before conversion");
  // Keep the two first-pass facts that the normalized observation columns replace.
  // The raw taxonomy, model notes, accepted photo and breed data are not rewritten.
  const original = new Map(db.prepare("SELECT id,finest_reliable_rank,domesticated FROM observations").all()
    .map(r => [String(r.id), { rank: r.finest_reliable_rank === null ? null : String(r.finest_reliable_rank),
                               domesticated: Boolean(r.domesticated) }]));
  const byId = new Map<string, Selection>();
  for (const o of observations) {
    if (o.status === "pending_settle" && pending.has(o.id)) byId.set(o.id, pending.get(o.id)!);
    else if (o.status === "settled" && o.bt && o.grade && o.historicalGrade) {
      byId.set(o.id, {bt:o.bt, grade:o.grade});
    } else {
      check((o.status === "failed" || (o.status === "settled" && o.tier === "none")) &&
        !o.historicalGrade && !o.bt, "Incomplete or in-flight observation");
    }
  }
  check(byId.size === summary.resolved + pending.size, "Lost observation");
  db.exec(bindingDDL);
  check(!db.prepare("SELECT 1 FROM catalogue_binding").get() &&
        !db.prepare("SELECT 1 FROM collection_redirects").get(), "Copy already converted");
  const update = db.prepare(`UPDATE observations SET taxon_key=?, domesticated=?, accepted_taxonomy_json=?,
    finest_reliable_rank=?, settle_tier=?, rarity=? WHERE id=?`);
  for (const [id, {bt,grade}] of byId) {
    const tier = catalogueTier(bt.rank);
    check(tier !== "none" && catalogue.inspectCard(bt.taxonId,bt.identity)?.grade === grade &&
      bt.version === catalogue.version && bt.gradeVersion === gradeVersion, "Invalid grade, rank or version");
    check(update.run(bt.taxonId, Number(bt.identity === "D"), accepted(bt, original.get(id)!), bt.rank, tier, grade, id).changes === 1,
      "Missing observation");
  }
  db.exec("UPDATE observations SET rarity=NULL WHERE status='failed' OR settle_tier='none'");
  const share = db.prepare("UPDATE shared_collection_credits SET taxon_key=? WHERE user_id=? AND observation_id=? AND trip_id=?");
  for (const s of sharedSources) {
    check(s.reason === "mapped" && !pending.has(s.observationId) &&
      share.run(byId.get(s.observationId)!.bt.taxonId,s.userId,s.observationId,s.tripId).changes === 1,
      "Invalid shared source");
  }

  const redirects = db.prepare("INSERT INTO collection_redirects(user_id,old_form,old_id,taxon_key,identity) VALUES (?,?,?,?,?)");
  const previous = new Map(legacyCards.map(c => [JSON.stringify([c.userId,c.identity,c.id]), c]));
  const used = new Set<string>();
  const insert = (form: "O"|"D") => {
    const pet = form === "D";
    return db.prepare("INSERT INTO " + tables[form] +
      "(id,user_id,taxon_key,rarity,cover_observation_id,common_name,scientific_name,first_collected_at,updated_at" +
      (pet ? ",lit_breed_ids_json,lit_free_breeds_json,unregistered_lit" : "") +
      ") VALUES (?,?,?,?,?,?,?,?,?" + (pet ? ",'[]','[]',0" : "") + ")");
  };
  const add = {O:insert("O"),D:insert("D")};
  db.exec("DELETE FROM collection_entries; DELETE FROM pet_collection_entries");
  for (const c of cards) {
    const refs = c.legacyIds.map(x => {
      const key = JSON.stringify([c.userId,x.identity,x.id]);
      const old = previous.get(key);
      check(old && !used.has(key) && old.targets.length === 1 && old.targets[0] === c.id &&
        (!old.coverObservationId || c.sources.includes(old.coverObservationId)), "Untraceable old card or cover");
      used.add(key);
      return old;
    });
    const keep = refs.filter(x => x.identity === c.identity).sort((a,b) =>
      a.firstCollectedAt - b.firstCollectedAt || a.id.localeCompare(b.id))[0];
    const id = keep?.id ?? randomUUID();
    for (const old of refs) if (old !== keep) redirects.run(c.userId,old.identity,old.id,c.taxonId,c.identity);
    const cover = byId.get(c.coverObservationId);
    check(cover && c.grade && c.grade === cover.grade && c.identity === cover.bt.identity &&
      c.taxonId === cover.bt.taxonId && c.sources.includes(c.coverObservationId), "Wrong card identity");
    const first = refs.length ? Math.min(...refs.map(v=>v.firstCollectedAt)) : c.firstSeenMs;
    const last = refs.length ? Math.max(...refs.map(v=>v.updatedAt)) : first;
    add[c.identity].run(id,c.userId,c.taxonId,c.grade,c.coverObservationId,cover.bt.displayName,cover.bt.name,first,last);
  }
  check(used.size === previous.size && previous.size === legacyCards.length,"Unmapped legacy entries");
  const removed = scrub(db);
  db.prepare("INSERT INTO catalogue_binding VALUES(1,?,?)").run(catalogue.version,gradeVersion);
  check(!exists(db,"rarity_cache"),"Retired cache was recreated");
  for (const o of db.prepare("SELECT id,status,accepted_taxonomy_json,rarity,taxon_key,domesticated FROM observations").all()) {
    const s = byId.get(String(o.id));
    if (!s) { check(o.rarity===null,"Residual grade"); continue; }
    const bt = parseCatalogTaxon(String(o.accepted_taxonomy_json));
    check(bt && bt.taxonId === o.taxon_key && bt.identity === (o.domesticated ? "D":"O") &&
      s.grade === o.rarity && s.bt.taxonId === bt.taxonId && s.bt.identity === bt.identity &&
      (o.status === "pending_settle") === pending.has(String(o.id)), "Observation readback failed");
  }
  for (const form of ["O","D"] as const) {
    const actual = db.prepare("SELECT * FROM "+tables[form]).all();
    check(actual.length===cards.filter(c=>c.identity===form).length,"Wrong collection size");
    for (const row of actual) {
      check(row.rarity===catalogue.inspectCard(String(row.taxon_key),form)?.grade,"Stale collection grade");
    }
  }
  check(!db.prepare(`SELECT 1 FROM shared_collection_credits c LEFT JOIN observations o ON c.observation_id=o.id
    WHERE o.status IS NOT 'settled' OR c.taxon_key IS NOT o.taxon_key OR c.trip_id IS NOT o.trip_id LIMIT 1`).get(),
    "Shared credit lost");
  const links = db.prepare("SELECT count(*) n FROM collection_redirects").get()!.n;
  return {version:catalogue.version,gradeVersion,observations:observations.length,opened:summary.resolved,
    pending:pending.size,oldCards:legacyCards.length,cards:cards.length,redirects:links,shared:sharedSources.length,
    removedCacheRows:removed,rewards:summary.rewardsIssued};
}

async function main() {
  const {values} = parseArgs({options:{copy:{type:"string"},out:{type:"string"},review:{type:"string"},
    "local-preview":{type:"boolean"},released:{type:"boolean"}}});
  check(values.copy && values.out && values.review && Boolean(values["local-preview"]) !== Boolean(values.released),
    "Require a closed --copy, --review, new --out and one of --local-preview or --released");
  check(process.env.NODE_ENV !== "production","Run offline, never in the serving process");
  process.env.BIOTRACE_CATALOGUE_MODE = values.released ? "fixed" : "preview";
  const copy = localPath(values.copy,true);
  const out = localPath(values.out,"destination");
  const hash = await digest(copy);
  const forms = parseFormReview(JSON.parse(readFileSync(localPath(values.review,"review"),"utf8")),hash);
  const handle = currentCatalogue();
  const input = new DatabaseSync(pathToFileURL(copy).href+"?mode=ro&immutable=1",{readOnly:true});
  let audit: Audit, pending: Map<string,Selection>;
  try {
    input.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY");
    integrity(input);
    check(Number(input.prepare("PRAGMA user_version").get()?.user_version) >= 4, "Require a current application backup");
    check(!input.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger'").get(), "Unexpected application trigger");
    audit = await buildAudit(input,handle.catalogue,handle.gradeVersion,forms);
    pending = await pendingSelections(input,handle.catalogue,handle.gradeVersion);
  } finally { input.close(); }
  const work = out+"."+randomUUID()+".building";
  copyFileSync(copy,work,constants.COPYFILE_EXCL);
  try {
    chmodSync(work,0o600);
    check(await digest(work) === hash, "Source changed");
    const db = new DatabaseSync(work);
    let result;
    try {
      db.exec("PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON; BEGIN IMMEDIATE");
      result = apply(db,handle,audit,pending);
      integrity(db);
      db.exec("COMMIT; VACUUM");
      integrity(db);
    } finally { db.close(); }
    check(await digest(localPath(values.copy,true)) === hash,"Source changed during conversion");
    const fd=openSync(work,"r+");
    try { fsyncSync(fd); } finally { closeSync(fd); }
    linkSync(work,localPath(values.out,"destination")); // Same directory, exclusive publication.
    console.log(JSON.stringify(result));
  } finally { unlinkSync(work); }
}

main().catch(e=>{ console.error("Offline conversion failed:",e.message); process.exitCode=1; }).finally(closeCatalogue);
