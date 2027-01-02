// Read-only API check of the complete priority list. This tests routing of names, not photos.
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { openPreviewCatalogue, currentCatalogue } from "../../src/taxonomy/runtime.ts";
import { resolveIdentification } from "../../src/taxonomy/identify.ts";
import { mockIdentifyResult } from "../../src/identify/mock.ts";
import { catalogueTier } from "../../src/taxonomy/tier.ts";

const path = n => fileURLToPath(new URL("../out/taxonomy-fixed-rc3/"+n,import.meta.url));
const released = process.argv.includes("--released");
if(released) {
  process.env.BIOTRACE_CATALOGUE_MODE="fixed";
  process.env.BIOTRACE_CATALOGUE_PATH=path("../taxonomy-release-1/catalogue/catalogue.sqlite");
  process.env.BIOTRACE_SCORES_PATH=path("../taxonomy-release-1/scores/scores.sqlite");
}
const handle = released ? currentCatalogue() : openPreviewCatalogue(path("catalogue/catalogue.sqlite"),path("scores/scores.sqlite"));
const c = handle.catalogue;
const mock = mockIdentifyResult({imagePath:"offline",mimeType:"image/jpeg"});
try {
  const lines = readFileSync(path("delta.tsv"),"utf8").trim().split(/\r?\n/).slice(1);
  const keys = new Set();
  const unresolved = [];
  let direct=0, assisted=0, species=0, o=0, d=0;
  for (const line of lines) {
    const [id,form,name,zh,rank,group,,,grade] = line.split("\t");
    assert.ok(!keys.has(id+form));
    keys.add(id+form);
    const card=c.inspectCard(id,form);
    assert.equal(card?.grade,grade,name);
    assert.equal(card.identity,form);
    const node=c.node(id);
    assert.equal(node.name,name);
    assert.equal(node.rank,rank);
    if(form==="O")o++;else d++;
    if (group!=="species")continue;
    assert.equal(catalogueTier(rank),"full");
    assert.equal(node.speciesId,node.taxonId);
    species++;
    assert.ok(zh && c.displayName(id,form));
    const basic={...mock,scientific_name:name,finest_reliable_rank:rank,common_name_zh:"",
      domesticated:false,alternatives:[],taxonomy:{kingdom:node.kingdom}};
    const first=await resolveIdentification(c,basic);
    if (first.taxonId===id && first.identity===form && first.card?.grade===grade) {
      direct++;
      continue;
    }
    const taxonomy=c.lineage(id).filter(n=>["kingdom","phylum","class","order","family","genus"].includes(n.rank))
      .map(n=>({rank:n.rank,name_la:n.name}));
    const rich=await resolveIdentification(c,{...basic,common_name_zh:zh,taxonomy,authority:node.authority||undefined});
    if (rich.taxonId===id && rich.identity===form && rich.card?.grade===grade)assisted++;
    else unresolved.push({name,id,rank:rich.rank,reason:rich.reason??rich.method});
  }
  assert.equal(species,9398);
  assert.equal(o,14228);
  assert.equal(d,2);
  console.log(JSON.stringify({positions:keys.size,species,direct,assisted,remaining:unresolved.length,examples:unresolved.slice(0,12)}));
  assert.equal(unresolved.length,0);
} finally {handle.close()}
