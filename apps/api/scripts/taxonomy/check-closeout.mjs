// Confirm the current catalogue response for every newly adjudicated identity.
// No real photos, prompts or remote providers are used.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {openPreviewCatalogue} from "../../src/taxonomy/runtime.ts";
import {resolveIdentification} from "../../src/taxonomy/identify.ts";
import {catalogueTier} from "../../src/taxonomy/tier.ts";
import {mockIdentifyResult} from "../../src/identify/mock.ts";
const dir=new URL("../out/taxonomy-fixed-rc2/",import.meta.url);
const path=name=>fileURLToPath(new URL(name,dir));
const handle=openPreviewCatalogue(path("catalogue/catalogue.sqlite"),path("scores/scores.sqlite"));
const {catalogue}=handle;
const mock=mockIdentifyResult({imagePath:"offline",mimeType:"image/jpeg"});
const rows=readFileSync(path("review.tsv"),"utf8").trim().split(/\r?\n/).slice(1);
let direct=0, higher=0, context=0;
try {
  for(const row of rows){
    const [id,form,name,rank,,,grade]=row.split("\t");
    const node=catalogue.node(id);
    assert.equal(node.name,name);
    assert.equal(catalogue.inspectCard(id,form)?.grade,grade,name);
    const input={...mock,scientific_name:name,common_name_zh:"",domesticated:form==="D",
      alternatives:[],finest_reliable_rank:rank,taxonomy:{kingdom:node.kingdom}};
    let res=await resolveIdentification(catalogue,input);
    if(catalogueTier(rank)==="none"){
      assert.equal(res.reason,"rank");
      higher++;
      continue;
    }
    if(res.taxonId===id)direct++;
    else {
      assert.equal(rank,"genus",name);
      assert.ok(!res.taxonId || res.method==="ancestor");
      const parents=catalogue.lineage(id).slice(0,-1);
      const family=parents.find(n=>n.rank==="family");
      const parent=parents.at(-1);
      res=await resolveIdentification(catalogue,{...input,taxonomy:{...input.taxonomy,family:family.name}},{
        // Synthetic disambiguation: provide only the immediate parent, never the grade.
        choose(options) {
          const match=options.filter(n=>n.parents.at(-1)?.name===parent.name);
          return match.length===1 ? match[0].number : "unsure";
        },
      });
      context++;
    }
    assert.equal(res.taxonId,id,name);
    assert.equal(res.card.grade,grade,name);
    assert.equal(res.identity,form);
  }
  assert.equal(rows.length,194);
  assert.equal(direct,190);
  assert.equal(higher,2);
  assert.equal(context,2);
  console.log({direct,higher,context});
} finally {handle.close()}
