/**
 * Offline proposal for the identity (O/D) review of a newer backup. Never use
 * an anonymous row number as an ID in another database. No score output.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { digest, localPath } from "./closed-copy.js";
import { parseFormReview } from "./migration-replay.js";
import type { Form } from "../../src/taxonomy/catalogue.js";

type Row = { id: string; evidence: string };
async function opened(path: string) {
  const sourceSha256 = await digest(path);
  const db = new DatabaseSync(pathToFileURL(path).href + "?mode=ro&immutable=1", {readOnly:true});
  let items: Row[];
  try {
    db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY");
    const rows = db.prepare(`SELECT id,taxon_key,scientific_name,common_name,finest_reliable_rank,
        domesticated,settle_tier,identify_subject_kind,taxonomy_json,accepted_taxonomy_json
      FROM observations WHERE status='settled' AND coalesce(settle_tier,'')<>'none'
        AND error IS NULL AND taxon_key<>'' AND rarity IS NOT NULL ORDER BY id`).all();
    items = rows.map(({id,...input}) => {
      if (typeof id!=="string" || !id) throw new Error("Invalid observation");
      return {id, evidence:createHash("sha256").update(JSON.stringify(input)).digest("hex")};
    });
    if (new Set(items.map(x=>x.id)).size!==items.length) throw new Error("Duplicate observation");
  } finally { db.close(); }
  if (await digest(localPath(path,true))!==sourceSha256) throw new Error("Review input changed");
  return {sourceSha256,items};
}

async function main() {
  const { values }=parseArgs({options:{
    sample:{type:"string"},review:{type:"string"},copy:{type:"string"},out:{type:"string"},
  }});
  if (process.env.NODE_ENV==="production" || !values.sample || !values.review || !values.copy || !values.out) {
    throw new Error("Offline only. Require --sample --review --copy --out");
  }
  const sample=localPath(values.sample,true), copy=localPath(values.copy,true);
  const out=localPath(values.out,false);
  if (sample===copy) throw new Error("Expected a distinct backup");
  const original=await opened(sample);
  const prior=parseFormReview(JSON.parse(readFileSync(localPath(values.review,"review"),"utf8")),original.sourceSha256);
  if (original.items.length!==prior.size || original.items.some(row=>!prior.has(row.id))) {
    throw new Error("Incomplete source identity review");
  }
  const groups=new Map<string,Form[]>();
  for (const {id,evidence} of original.items) {
    const bucket=groups.get(evidence) ?? [];
    bucket.push(prior.get(id)!);
    groups.set(evidence,bucket);
  }
  const latest=await opened(copy);
  const counts=new Map<string,number>();
  for (const {evidence} of latest.items) counts.set(evidence,(counts.get(evidence)??0)+1);
  const forms: [string,Form][]=[], needsReview:string[]=[];
  for (const {id,evidence} of latest.items) {
    const votes=groups.get(evidence);
    if (!votes || votes.length!==counts.get(evidence) || new Set(votes).size!==1) {
      needsReview.push(id);
    } else {
      forms.push([id,votes[0]]);
    }
  }
  const missingGroups=[...groups.keys()].filter(key=>!counts.has(key)).length;
  const incomplete=needsReview.length>0 || missingGroups>0;
  const summary={source:original.items.length,latest:latest.items.length,matched:forms.length,
    review:needsReview.length,missingGroups};
  const proposal={sourceSha256:latest.sourceSha256,forms,
    ...(incomplete ? {needsReview,missingGroups} : {})};
  if (!incomplete) parseFormReview(proposal,latest.sourceSha256);
  if (await digest(localPath(copy,true))!==latest.sourceSha256) throw new Error("Backup changed");
  writeFileSync(out,JSON.stringify(proposal)+"\n",{flag:"wx",mode:0o600});
  console.log(JSON.stringify(summary));
  // An incomplete report is intentionally not a valid input to replace-scores.
  if (incomplete) process.exitCode=2;
}
main().catch(err=>{ console.error("Cannot bind identity review:",err.message); process.exitCode=1; });
