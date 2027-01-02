// Real API middleware, job queues, settlement and collection operations in memory.
// No external providers, development data directory, secrets or photos.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { setTimeout as pause } from "node:timers/promises";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { tmpdir } from "node:os";
import { join } from "node:path";
const run=process.argv[2]||"run-6";
assert.match(run,/^(?:app|run)-[a-z0-9-]+$/);
const released=process.argv.includes("--released");
const worldZh=released||process.argv.includes("--world-zh");
const closeout=worldZh||process.argv.includes("--closeout");
const serving=closeout||process.argv.includes("--serving");
const edition=released?"taxonomy-release-1":worldZh?"taxonomy-fixed-rc3":closeout?"taxonomy-fixed-rc2":"taxonomy-fixed-rc1";
const collection=serving||process.argv.includes("--collection");
const modern=collection||process.argv.includes("--v4");
const snapshot=collection?"taxonomy-v5-collection-r3":modern?"taxonomy-v4-cn":"taxonomy-v3-cn";
const campaign=collection?"taxonomy-grades-collection-r1":modern?"taxonomy-grades-cn-r2":"taxonomy-grades-cn-r1";
process.env.BIOTRACE_CATALOGUE_MODE="preview";
process.env.BIOTRACE_CATALOGUE_PATH=fileURLToPath(new URL("../out/"+snapshot+"/catalogue.sqlite",import.meta.url));
process.env.BIOTRACE_SCORES_PATH=fileURLToPath(new URL("../out/"+campaign+"/"+run+"/scores.sqlite",import.meta.url));
if (serving) {
  process.env.BIOTRACE_CATALOGUE_PATH=fileURLToPath(new URL("../out/"+edition+"/catalogue/catalogue.sqlite",import.meta.url));
  process.env.BIOTRACE_SCORES_PATH=fileURLToPath(new URL("../out/"+edition+"/scores/scores.sqlite",import.meta.url));
}
const config={
  databaseUrl:"file::memory:",databasePath:join(tmpdir(),crypto.randomUUID(),"test.db"),
  identifyMock:true,identifyDailyLimit:30,gbifEnabled:true,
  identifyConcurrency:1,settleConcurrency:1,sessionSecret:crypto.randomUUID(),sessionTtlMs:60000,
  uploadDir:join(tmpdir(),crypto.randomUUID()),identifyVlModels:[],
  tiandituServerKey:"",adminBootstrapUsername:"",adminBootstrapPassword:"",dataDir:tmpdir(),
};
const fixture="data:text/javascript,"+encodeURIComponent("export const env = "+JSON.stringify(config));
registerHooks({resolve(specifier,ctx,next){
  return /\/env\.(?:ts|js)$/.test(specifier) ? {url:fixture,shortCircuit:true}:next(specifier,ctx);
}});
let outgoing=0;
globalThis.fetch=async()=>{outgoing++;throw new Error("network forbidden")};
const {env}=await import("../../src/env.js");
assert.equal(env.databaseUrl,"file::memory:");
const {db,migrate}=await import("../../src/db/index.ts");
const {observations,users,adminUsers,trips,tripMembers,collectionEntries,sharedCollectionCredits}=
   await import("../../src/db/schema.ts");
const {observationRoutes}=await import("../../src/routes/observations.ts");
const {collectionRoutes}=await import("../../src/routes/collection.ts");
const {catalogueRoutes}=await import("../../src/routes/catalogue.ts");
const {adminRoutes}=await import("../../src/routes/admin.ts");
const {createSessionToken}=await import("../../src/auth.ts");
const {createAdminSessionToken}=await import("../../src/admin/auth.ts");
const {computeSettle}=await import("../../src/settle/rules.ts");
const {enqueueIdentify}=await import("../../src/jobs/identify.ts");
const {currentCatalogue,closeCatalogue}=await import("../../src/taxonomy/runtime.ts");
const {mockIdentifyResult}=await import("../../src/identify/mock.ts");
const {parseCatalogTaxon}=await import("../../src/settle/taxon.ts");
const {originalTaxonomyJson}=await import("../../src/taxonomy/local.ts");
await migrate();
const now=new Date();
for(const id of ["owner","member"]){
  await db.insert(users).values({id,email:id+"@example.invalid",passwordHash:"-",createdAt:now});
}
await db.insert(adminUsers).values({id:"test-admin",username:"test-admin",passwordHash:"-",createdAt:now});
await db.insert(trips).values({id:"trip",title:"trip",userId:"owner",createdAt:now});
for(const userId of ["owner","member"])await db.insert(tripMembers).values({userId,tripId:"trip",joinedAt:now});
const app=new Hono();
app.route("/o",observationRoutes);
app.route("/c",collectionRoutes);
app.route("/catalogue",catalogueRoutes);
app.route("/admin",adminRoutes);
async function req(path,method="GET",actor="owner") {
  const cookie=actor==="admin"?"bt_admin_session="+createAdminSessionToken("test-admin"):"bt_session="+createSessionToken(actor);
  const response=await app.request(path,{method,headers:{cookie}});
  const body=await response.text();
  return {code:response.status,body:JSON.parse(body)};
}
function photo(name,extra={}) {
  return {...mockIdentifyResult({imagePath:"offline",mimeType:"image/jpeg"}),common_name_zh:"",
    taxonomy:{kingdom:{name_la:"Animalia",name_zh:null}},scientific_name:name,...extra};
}
async function settle(v,review){
  return computeSettle({identification:v,scientificName:v.scientific_name,commonName:v.common_name_zh,
     taxonomyJson:originalTaxonomyJson(v),finestReliableRank:v.finest_reliable_rank,domesticated:v.domesticated,review});
}
process.env.BIOTRACE_CATALOGUE_MODE=released?"preview":"fixed";
assert.throws(()=>currentCatalogue(),/mismatch/);
process.env.BIOTRACE_CATALOGUE_MODE=released?"fixed":"preview";
const bind=currentCatalogue();
assert.equal(bind.catalogue.publication,released?"released":"draft");
try {
  if (released) {
    for(const [name,rank,kingdom,expected] of [
      ["Seraphsidae","family","Animalia","SSR"], ["Baccigeridae","family","Animalia","UR"],
      ["Protosteliomycetes","class","Protozoa","SSR"],
    ]){
      const node=bind.catalogue.resolve({name,rank,kingdom});
      assert.equal(node.status,"unique");
      assert.equal(bind.catalogue.inspectCard(node.node.taxonId,"O").grade,expected);
    }
  }
  const tiger=await settle(photo("Panthera tigris"));
  assert.equal(tiger.rarity,"UR");
  assert.match(tiger.taxonKey,/^bt_[0-9a-f]{24}$/);
  const p=await settle(photo("Tritodynamia horvathi G. Nobili, 1905"));
  assert.equal(p.catalogTaxon.displayName,"霍氏三强蟹");
  const oldCrab=await settle(photo("Tritodynamia horvathi",{taxonomy:{
    kingdom:"Animalia",class:"Malacostraca",order:"Decapoda",family:"Macrophthalmida",genus:"Tritodynamia",
  }}));
  assert.equal(oldCrab.taxonKey,p.taxonKey);
  assert.equal(oldCrab.acceptedTaxonomy.family.name_la,"Varunidae");
  assert.equal(bind.catalogue.resolve({name:"Escherichia coli",rank:"species",kingdom:"Bacteria"}).status,"unique");
  assert.equal(bind.catalogue.resolve({name:"Bacteria",rank:"genus",kingdom:"Bacteria"}).status,"unresolved");
  const pair=photo("Panthera tigris",{alternatives:["Panthera leo"]});
  let calls=0;
  const selected=await settle(pair,{choose: options=>{
    calls++;
    assert.equal(options.length,2);
    assert.ok(options.every(x=>!("grade" in x)&&!("taxonId" in x)));
    return options.find(x=>x.name==="Panthera tigris").number;
  }});
  assert.equal(calls,1);
  assert.equal(selected.taxonKey,tiger.taxonKey);
  const replay=await computeSettle({taxonomyJson:originalTaxonomyJson(pair),previousSelection:selected.catalogTaxon});
  assert.equal(replay.taxonKey,tiger.taxonKey);
  const dog=await settle(photo("Canis lupus",{domesticated:true}));
  const wolf=await settle(photo("Canis lupus"));
  assert.equal(dog.taxonKey,wolf.taxonKey);
  assert.equal(dog.rarity,"N");
  assert.equal(wolf.rarity,"UR");
  if (collection) {
    const oldDog=await settle(photo("Canis familiaris"));
    assert.equal(oldDog.taxonKey,dog.taxonKey);
    assert.equal(oldDog.catalogTaxon.identity,"D");
    assert.equal(oldDog.rarity,dog.rarity);
    const wasp=await settle(photo("Polistes",{finest_reliable_rank:"genus",
      taxonomy:{kingdom:"Animalia",family:"Eumenidae"}}));
    assert.deepEqual(wasp.catalogTaxon.lineage.slice(-4).map(n=>n.rank),["family","subfamily","tribe","genus"]);
    assert.equal(wasp.acceptedTaxonomy.family.name_la,"Vespidae");
    assert.ok(wasp.rarity);
  }
  const rice=await settle(photo("Oryza sativa subsp. indica",{taxonomy:{kingdom:"Plantae"},
    finest_reliable_rank:"subspecies",domesticated:true}));
  assert.equal(rice.catalogTaxon.rank,"subspecies");
  assert.equal(rice.catalogTaxon.identity,"O");
  assert.notEqual(rice.catalogTaxon.speciesId,rice.taxonKey);
  assert.equal(rice.settleTier,"full");
  const missing=await settle(photo("Imaginary nonexistent"));
  assert.equal(missing.taxonKey,null);
  assert.equal(missing.rarity,null);
  if(closeout) {
    for(const [name,grade] of [["Lipotes vexillifer","LR"],["Psephurus gladius","XR"],["Acipenser dabryanus","LR"],
      ["Cyprinus yilongensis","XR"],["Hippopotamus amphibius","UR"],["Crocodylus niloticus","UR"]]) {
      const actual=await settle(photo(name));
      assert.equal(actual.rarity,grade,name);
      assert.equal(actual.catalogTaxon.name,name);
    }
    const flytrap=await settle(photo("Dionaea muscipula",{taxonomy:{kingdom:"Plantae"}}));
    assert.equal(flytrap.rarity,"SSR");
    assert.equal(flytrap.catalogTaxon.displayName,"捕蝇草");
  }
  if(worldZh) {
    const wild=await settle(photo("Bubalus bubalis",{domesticated:false}));
    const domestic=await settle(photo("Bubalus bubalis",{domesticated:true}));
    assert.ok(wild.rarity && domestic.rarity);
    assert.equal(wild.taxonKey,domestic.taxonKey);
    assert.deepEqual([wild.catalogTaxon.identity,domestic.catalogTaxon.identity],["O","D"]);
    assert.equal((await settle(photo("Bubalus bubalis",{common_name_zh:"家水牛"}))).catalogTaxon.identity,"D");
    const bird=await settle(photo("Upupa epops"));
    assert.ok(bird.rarity);
    assert.equal(bird.catalogTaxon.name,"Upupa epops");
  }
  const unknown=await settle(photo(closeout?"Amphialycus mayteni":"Lipotes vexillifer"));
  assert.equal(unknown.catalogDecision,"ungraded");
  assert.equal(unknown.taxonKey,null);
  assert.equal(unknown.rarity,null);
  assert.equal((await settle(photo("Homo sapiens"))).taxonKey,null);
  const item={id:"sample",userId:"owner",tripId:"trip",status:"analyzing",displayPath:"offline.jpg",createdAt:now,updatedAt:now};
  await db.insert(observations).values(item);
  enqueueIdentify({observationId:item.id,imagePath:"offline.jpg",mimeType:"image/jpeg"});
  const read=()=>db.query.observations.findFirst({where:eq(observations.id,item.id)});
  let r;
  for(let i=0;i<300;i++){
    r=await read();
    if(r.status!=="analyzing")break;
    await pause(20);
  }
  assert.equal(r.status,"pending_settle",JSON.stringify(r));
  const id=parseCatalogTaxon(r.acceptedTaxonomyJson);
  assert.equal(r.taxonKey,id.taxonId);
  assert.equal(id.gradeVersion,bind.gradeVersion);
  assert.ok(id.lineage.some(n=>n.rank==="family"));
  assert.equal(r.rarity,"N");
  if(modern) {
    const namedOrder=bind.catalogue.resolve({name:"Scleralcyonacea",rank:"order",kingdom:"Animalia"});
    assert.equal(namedOrder.status,"unique");
    assert.ok(!bind.catalogue.displayName(namedOrder.node.taxonId).endsWith("亚目"));
    const labels=bind.catalogue.resolve({name:"Miyakea",rank:"genus",kingdom:"Animalia"});
    assert.equal(labels.status,"ambiguous");
    const classes=labels.candidates.map(x=>bind.catalogue.lineage(x.taxonId).find(z=>z.rank==="class")?.name);
    assert.deepEqual(classes.sort(),["Insecta","Malacostraca"]);
    const shrimp=await settle(photo("Miyakea nepa"));
    assert.equal(shrimp.catalogTaxon.lineage.find(n=>n.rank==="class").name,"Malacostraca");
    const barnacle=await settle(photo("Temnaspis amygdalum"));
    assert.equal(barnacle.catalogTaxon.lineage.find(n=>n.rank==="class").name,"Maxillopoda");
    const ants=await settle(photo("Formicidae",{finest_reliable_rank:"family"}));
    assert.equal(ants.settleTier,"weak");
    assert.equal(ants.rarity,"N");
    const upper=await settle(photo("Vespoidea",{finest_reliable_rank:"superfamily"}));
    assert.equal(upper.rarity,"N");
    const overseas=await settle(photo("Macropus giganteus"));
    if (run.startsWith("app-")) assert.ok(overseas.rarity);
  }
  const pre=await req("/o/sample");
  assert.equal(pre.code,200);
  assert.ok(!JSON.stringify(pre.body).includes(id.taxonId));
  const [one,two]=await Promise.all([req("/o/sample/settle","POST"),req("/o/sample/settle","POST","member")]);
  assert.deepEqual([one.code,two.code].sort(),[200,400]);
  assert.equal((await db.select().from(collectionEntries)).length,2);
  assert.equal((await db.select().from(sharedCollectionCredits)).length,1);
  assert.equal((await app.request("/catalogue/search?q=Oryza")).status,401);
  const search=await req("/catalogue/search?q="+encodeURIComponent("杜鹃花属"));
  assert.equal(search.code,200,JSON.stringify(search.body));
  const rhodo=search.body.hits.find(n=>n.name==="Rhododendron" && n.rank==="genus");
  assert.ok(rhodo);
  const page=await req("/catalogue/branch?id="+rhodo.taxonId);
  assert.equal(page.code,200);
  assert.equal(page.body.node.direct,0);
  assert.equal(page.body.node.descendants,0);
  assert.equal(page.body.children.length,48);
  assert.equal(page.body.next,48);
  assert.ok(!JSON.stringify(page.body).includes('"rarity"'));
  const more=await req("/catalogue/branch?id="+rhodo.taxonId+"&offset="+page.body.next);
  assert.equal(new Set([...page.body.children,...more.body.children].map(x=>x.taxonId)).size,
    page.body.children.length+more.body.children.length);
  const sparrow=await req("/catalogue/branch?id="+id.taxonId);
  assert.equal(sparrow.body.node.direct,1);
  assert.equal(sparrow.body.lineage.at(-1).taxonId,id.taxonId);
  const passerId = id.lineage.find(n=>n.rank==="genus").taxonId;
  const passer=await req("/catalogue/branch?id="+passerId,"GET","member");
  assert.equal(passer.code,200);
  assert.equal(passer.body.node.descendants,1);
  assert.equal(passer.body.node.direct,0);
  assert.equal((await req("/catalogue/branch?id=0%3AAnimalia")).code,200);
  assert.equal((await req("/catalogue/branch?id="+id.taxonId+"&offset=-1")).code,400);
  for(const actor of ["owner","member"]){
    const list=await req("/c","GET",actor);
    assert.equal(list.code,200);
    assert.ok(JSON.stringify(list.body).includes("Passer montanus"));
    assert.ok(JSON.stringify(list.body).includes(id.taxonId));
    assert.ok(!JSON.stringify(list.body).includes("btTrace"));
  }
  const admin=await req("/admin/observations/sample/recompute-settle","POST","admin");
  assert.equal(admin.code,200,JSON.stringify(admin));
  assert.equal((await read()).taxonKey,id.taxonId);
  assert.equal((await db.select().from(collectionEntries)).length,2);
  const removed=await req("/admin/observations/sample","DELETE","admin");
  assert.equal(removed.code,200,JSON.stringify(removed));
  assert.equal((await db.select().from(collectionEntries)).length,0);
  assert.equal((await db.select().from(sharedCollectionCredits)).length,0);
  assert.equal((await db.$client.execute("SELECT 1 FROM sqlite_master WHERE name='rarity_cache'")).rows.length,0);
  for (const [path, method] of [["rarity-cache","GET"],["rarity-models","GET"],["rarity-cache/rescore","POST"],["rarity-cache/recompute","POST"]]) {
    assert.equal((await app.request("/admin/"+path,{method,headers:{cookie:"bt_admin_session="+createAdminSessionToken("test-admin")}})).status,404);
  }
  assert.equal(outgoing,0);
  console.log("OK",run,bind.gradeVersion,"offline queue, review, fixed grade, concurrent reveal, sharing, admin reprice and deletion");
}finally{closeCatalogue()}
