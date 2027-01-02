// Offline integration checks. Run with tsx against a locally built preview, never the app database.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { Catalogue } from "../../src/taxonomy/catalogue.ts";

const draft = process.env.BIOTRACE_CATALOGUE_DRAFT || "taxonomy-v1";
assert.match(draft,/^taxonomy-[A-Za-z0-9_-]+$/);
const target = fileURLToPath(new URL("../out/" + draft + "/catalogue.sqlite", import.meta.url));
const db = new DatabaseSync(target, { readOnly: true });
try {
  assert.throws(() => new Catalogue(db), /Unreleased/);
  const catalog = new Catalogue(db, { preview: true });
  const lookup = (name, rank, kingdom) => catalog.resolve({ name, rank, kingdom });
  function unique(name, rank, kingdom) {
    const result = lookup(name, rank, kingdom);
    assert.equal(result.status, "unique", JSON.stringify({ name, rank, kingdom, result }));
    return result.node;
  }

  const w = unique("Canis lupus", "species","Animalia");
  assert.equal(catalog.inspectCard(w.taxonId,"D").grade,"N");
  assert.equal(catalog.inspectCard(w.taxonId,"O").grade,"UR");
  assert.equal(catalog.encounterPolicy(w.taxonId,"O")[0].basis,"wild-population");
  assert.equal(catalog.encounterPolicy(w.taxonId,"D")[0].basis,"domestic");
  assert.equal(unique("家犬","species","Animalia").taxonId,w.taxonId);
  assert.deepEqual(catalog.topics(w.taxonId,"D"),[]);
  assert.equal(lookup("Ormosia formosana","species").status,"ambiguous");
  const ormosia = unique("Ormosia formosana","species","Plantae");
  const fly = unique("Ormosia formosana","species","Animalia");
  assert.notEqual(ormosia.taxonId,fly.taxonId);
  assert.equal(unique("台湾红豆","species","Plantae").taxonId,ormosia.taxonId);
  assert.equal(catalog.resolve({name:"Ormosia formosana",rank:"species",ancestors:[fly.parentId]}).node.taxonId,fly.taxonId);
  assert.equal(lookup("Ficus","genus").status,"ambiguous");
  assert.equal(lookup("Panthera tigris","genus").status,"unresolved");
  assert.equal(lookup("UnknownImaginarySpecies","species").status,"unresolved");
  assert.equal(unique("  cervus   ALBIROSTRIS  ","species","Animalia").taxonId,
    unique("Przewalskium albirostre","species","Animalia").taxonId);
  const rice = unique("Oryza sativa","species","Plantae");
  const children = ["indica","japonica"].map(n=>unique("Oryza sativa subsp. "+n,"subspecies","Plantae"));
  assert.equal(new Set(children.map(x=>x.taxonId)).size,2);
  assert.equal(rice.speciesId,rice.taxonId);
  assert.equal(catalog.inspectCard(rice.taxonId,"D"),null);
  assert.equal(catalog.encounterPolicy(rice.taxonId,"O")[0].basis,"ordinary-growing-body");
  const mushroom = unique("Pleurotus eryngii","species","Fungi");
  assert.equal(catalog.encounterPolicy(mushroom.taxonId,"O")[0].basis,"ordinary-growing-body");
  assert.equal(catalog.inspectCard(mushroom.taxonId,"D"),null);
  for(const sub of children) {
    assert.equal(sub.speciesId,rice.taxonId);
    assert.equal(sub.parentId,rice.taxonId);
    assert.equal(catalog.lineage(sub.taxonId).at(-2).taxonId,rice.taxonId);
    assert.ok(catalog.children(rice.taxonId).some(x=>x.taxonId===sub.taxonId));
    assert.equal(catalog.inspectCard(sub.taxonId,"O").grade,"R");
    assert.equal(catalog.inspectCard(sub.taxonId,"D"),null);
  }
  assert.notEqual(rice.taxonId, unique("Oryza rufipogon","species","Plantae").taxonId);
  assert.throws(()=>catalog.children(rice.taxonId,0,10000),RangeError);
  console.log("OK: draft gate, independent identities, name collisions, synonyms, subranks, ancestors and pagination");
} finally {
  db.close();
}
