// End-to-end preview only. Never import an unapproved candidate file into the live app.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { mockIdentifyResult } from "../../src/identify/mock.ts";
import { Catalogue } from "../../src/taxonomy/catalogue.ts";
import { resolveIdentification } from "../../src/taxonomy/identify.ts";
import { rehearseCollection } from "../../src/taxonomy/replay.ts";

const name=process.argv[2] || "run-1";
assert.match(name,/^(?:app|run)-[a-zA-Z0-9-]+$/);
const modern=process.argv.includes("--v4");
const collection=process.argv.includes("--collection");
const dir=new URL("../out/"+(collection?"taxonomy-grades-collection-r1":modern?"taxonomy-grades-cn-r2":"taxonomy-grades-cn-r1")+"/"+name+"/",import.meta.url);
const root=new URL("../out/"+(collection?"taxonomy-v5-collection-r3":modern?"taxonomy-v4-cn":"taxonomy-v3-cn")+"/",import.meta.url);
const json=url=>JSON.parse(readFileSync(url,"utf8").replace(/^\uFEFF/,""));
const info=json(new URL("report.json",dir));
const baseFile=new URL("catalogue.sqlite",root);
const scoreFile=new URL("scores.sqlite",dir);
async function fingerprint(url){
  const hash=createHash("sha256");
  for await(const chunk of createReadStream(url)) hash.update(chunk);
  return hash.digest("hex");
}
assert.equal(await fingerprint(baseFile),info.catalogue_sha256);
assert.equal(await fingerprint(scoreFile),info.hashes["scores.sqlite"]);
const db=new DatabaseSync(fileURLToPath(baseFile),{readOnly:true});
const supplement=new DatabaseSync(fileURLToPath(scoreFile),{readOnly:true});
try {
  const query=supplement.prepare("SELECT grade,method FROM score WHERE taxon_id=? AND identity=?");
  class Draft extends Catalogue {
    constructor(){
      super(db,{preview:true});
      const metadata=Object.fromEntries(supplement.prepare("SELECT * FROM metadata").all().map(r=>[r.name,r.value]));
      assert.equal(this.version,metadata.version);
      assert.equal(metadata.grade_version,info.grade_version);
      assert.equal(this.publication,"draft");
      assert.equal(metadata.status,"draft-only");
      assert.equal(metadata.catalogue_sha256,info.catalogue_sha256);
      assert.equal(metadata.input_sha256,info.input_sha256);
    }
    inspectCard(id,identity){
      const card=super.inspectCard(id,identity);
      if(!card)return null;
      const score=query.get(id,identity);
      if(!score)return {...card,grade:null,state:"ungraded"};
      if(card.grade && !["ancestor-revision","reanchored-revision"].includes(score.method))assert.equal(card.grade,score.grade);
      return {...card,grade:score.grade,state:"preview/"+score.method};
    }
  }
  const draft=new Draft();
  assert.throws(()=>new Catalogue(db),/Unreleased/);
  assert.equal(supplement.prepare("SELECT count(*) AS n FROM score").get().n,info.now);
  const base=mockIdentifyResult({imagePath:"offline",mimeType:"image/jpeg"});
  const photo=(scientific_name,common_name_zh,rank,kingdom)=>({...base,scientific_name,common_name_zh,
    taxonomy:{kingdom},finest_reliable_rank:rank,domesticated:false});
  const zh=photo("","杜鹃花属","genus","Plantae");
  const la=photo("Rhododendron","","genus","Plantae");
  const first=await resolveIdentification(draft,zh);
  const second=await resolveIdentification(draft,la);
  assert.equal(first.status,"resolved");
  assert.equal(first.taxonId,second.taxonId);
  assert.equal(first.card.grade,query.get(first.taxonId,"O").grade);
  const events=[zh,la].map((identification,i)=>({ownerId:"tester",photoId:String(i),id:String(i),revision:1,
      historicalGrade:null,legacyKey:null,observedAtMs:i,identification}));
  const replay=await rehearseCollection(draft,events.concat(events));
  assert.equal(replay.cards.length,1);
  assert.equal(replay.cards[0].observations.length,2);
  assert.equal(replay.cards[0].candidateGrade,first.card.grade);
  assert.equal(replay.rewardsIssued,0);
  const order=["N","R","SR","SSR","UR","LR"];
  const row=supplement.prepare("SELECT * FROM score WHERE method='anchor-recomputed' ORDER BY taxon_id LIMIT 1").get();
  const anchor=query.get(row.anchor,row.identity);
  assert.equal(row.grade,order[Math.min(5,Math.max(3,order.indexOf(anchor.grade)+1))]);
  assert.ok(draft.lineage(row.taxon_id).some(n=>n.taxonId===row.anchor));
  const wolf=draft.resolve({name:"Canis lupus",rank:"species",kingdom:"Animalia"});
  assert.equal(wolf.status,"unique");
  assert.equal(draft.inspectCard(wolf.node.taxonId,"O").grade,"UR");
  assert.equal(draft.inspectCard(wolf.node.taxonId,"D").grade,"N");
  const hold=db.prepare("SELECT taxon_id,identity FROM grade_candidate WHERE grade IS NULL ORDER BY taxon_id LIMIT 500").all()
    .find(x=>!query.get(x.taxon_id,x.identity));
  assert.ok(hold);
  assert.equal(draft.inspectCard(hold.taxon_id,hold.identity).grade,null);
  console.log("OK",name,info.now,"candidates",first.name,first.card.grade,"two names one card, fallback and unsolved cases");
} finally {supplement.close();db.close()}
