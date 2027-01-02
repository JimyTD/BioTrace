// Synthetic identification cases against the two pinned collection files. No user records.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { mockIdentifyResult } from "../../src/identify/mock.ts";
import { openPreviewCatalogue } from "../../src/taxonomy/runtime.ts";
import { resolveIdentification } from "../../src/taxonomy/identify.ts";

const file = name => fileURLToPath(new URL("../out/" + name, import.meta.url));
const handle = openPreviewCatalogue(file("taxonomy-v5-collection-r3/catalogue.sqlite"),
  file("taxonomy-grades-collection-r1/app-10/scores.sqlite"));
const { catalogue } = handle;
const base = mockIdentifyResult({imagePath:"offline",mimeType:"image/jpeg"});
const run = (name, opts={}) => resolveIdentification(catalogue,{
  ...base, taxonomy:{kingdom:"Animalia"}, scientific_name:name, common_name_zh:"",
  domesticated:false, alternatives:[], ...opts,
});
const hit = async (name, opts={}) => {
  const r=await run(name,opts);
  assert.equal(r.status,"resolved",name);
  assert.equal(r.method,"direct",name);
  assert.ok(r.card.grade,name);
  return r;
};
try {
  const dog = await hit("Canis familiaris");
  const wolf = await hit("Canis lupus");
  assert.equal(dog.taxonId,wolf.taxonId);
  assert.deepEqual([dog.identity,wolf.identity],["D","O"]);
  for (const result of [await hit("Canis lupus familiaris"),await hit("Canis lupus",{common_name_zh:"家犬"}),
    await hit("",{common_name_zh:"家犬"})]) assert.deepEqual(result.card,dog.card);
  assert.equal((await hit("Mustela putorius furo")).identity,"D");
  assert.equal((await hit("Bos taurus")).identity,"D");
  assert.equal((await hit("Cairina moschata")).identity,"O");
  assert.equal((await hit("Cairina moschata",{domesticated:true})).identity,"D");
  const koi=await hit("Cyprinus rubrofuscus",{common_name_zh:"锦鲤（观赏型）"});
  const carp=await hit("Cyprinus carpio");
  assert.deepEqual((await hit("Cyprinus carpio",{common_name_zh:"锦鲤"})).card,koi.card);
  assert.equal(koi.taxonId,carp.taxonId);
  assert.deepEqual([koi.identity,carp.identity],["D","O"]);
  assert.notEqual((await hit("Cyprinus rubrofuscus")).taxonId,carp.taxonId);
  const horse = await hit("Equus ferus caballus");
  const genus=await hit("",{common_name_zh:"马属",finest_reliable_rank:"genus"});
  assert.equal(horse.lineage.find(n=>n.rank==="genus").taxonId,genus.taxonId);
  for (const [a,b] of [["Pterorhinus sannio","Garrulax sannio"],["Phoenicurus fuliginosus","Rhyacornis fuliginosa"],
    ["Zenopontonia imperator","Periclimenes imperator"],["Lysiosquillina maculata","Lysiosquilla maculata"],
    ["Cyanoderma ruficeps","Stachyridopsis ruficeps"],["Bubulcus coromandus","Ardea coromanda"]]) {
    const alias=await hit(a,{taxonomy:{kingdom:"Animalia",genus:a.split(" ")[0]}});
    assert.deepEqual(alias.card,(await hit(b)).card);
  }
  const wasp=await hit("Polistes",{finest_reliable_rank:"genus",taxonomy:{kingdom:"Animalia",family:"Eumenidae"}});
  assert.deepEqual(wasp.lineage.slice(-4).map(n=>n.name),["Vespidae","Polistinae","Polistini","Polistes"]);
  assert.ok(wasp.lineage.slice(-4).every(n=>catalogue.inspectCard(n.taxonId,"O")?.grade));
  assert.equal((await run("Polistes",{finest_reliable_rank:"genus",taxonomy:{kingdom:"Animalia",family:"Felidae"}})).status,"observation");
  const plant = {kingdom:"Plantae"};
  assert.equal((await hit("Cirsium arvense",{common_name_zh:"蓟",taxonomy:plant})).name,"Cirsium arvense");
  const willow=await run("Salix shangri-laensis",{taxonomy:{...plant,genus:"Salix"}});
  assert.deepEqual([willow.method,willow.rank,willow.name],["ancestor","genus","Salix"]);
  const tree=await hit("Metasequoia glyptostroboides",{taxonomy:{...plant,genus:"Metasequoia",family:"Cupressaceae",order:"Pinales"}});
  assert.equal(tree.lineage.find(n=>n.rank==="order").name,"Cupressales");
  for (const taxonomy of [plant,{kingdom:"Animalia",genus:"Felis"},{kingdom:"Animalia",class:"Insecta",genus:"Canis"}]) {
    assert.equal((await run("Canis lupus",{taxonomy})).status,"observation");
  }
  assert.equal((await hit("Panthera tigris",{notes:"动物园"})).identity,"O");
  assert.deepEqual((await hit("Panthera tigris",{notes:"野外"})).card,(await hit("Panthera tigris",{notes:"动物园"})).card);
  for(const name of ["Cyprininae","Felinae","Caprinae"]) {
    const r=await hit(name,{finest_reliable_rank:"subfamily",domesticated:true});
    assert.equal(r.identity,"D");
    assert.equal(r.encounterPolicy[0].basis,"domestic");
  }
  console.log("OK collection aliases, former parents, identity separation and fallback");
} finally {
  handle.close();
}
