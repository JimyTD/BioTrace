// Local integration and migration rehearsal. No user database, photos or network.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { mockIdentifyResult } from "../../src/identify/mock.ts";
import { Catalogue } from "../../src/taxonomy/catalogue.ts";
import { resolveIdentification } from "../../src/taxonomy/identify.ts";
import { rehearseCollection } from "../../src/taxonomy/replay.ts";

const draft = process.env.BIOTRACE_CATALOGUE_DRAFT || "taxonomy-v3-cn";
assert.match(draft,/^taxonomy-[A-Za-z0-9_-]+$/);
const db = new DatabaseSync(fileURLToPath(new URL("../out/"+draft+"/catalogue.sqlite",import.meta.url)),{readOnly:true});
try {
  const catalog = new Catalogue(db,{preview:true});
  const input = (name,props={}) => ({ ...mockIdentifyResult({imagePath:"offline",mimeType:"image/jpeg"}),
    scientific_name:name,common_name_zh:"",taxonomy:{kingdom:"Animalia"},domesticated:false,...props });
  const encounter = async (name,props) => {
    const result = await resolveIdentification(catalog,input(name,props));
    assert.equal(result.status,"resolved",JSON.stringify(result));
    return result;
  };
  const crab = await encounter("Tritodynamia horvathi");
  assert.equal(crab.taxonId,(await encounter("",{common_name_zh:"霍氏三强蟹"})).taxonId);
  assert.equal(crab.taxonId,(await encounter("Tritodynamia horvathi G. Nobili, 1905")).taxonId);
  assert.equal(crab.displayName,"霍氏三强蟹");
  if (catalog.version.endsWith("-zh1")) {
    for (const [name,zh,rank,kingdom] of [
      ["Canidae","犬科","family","Animalia"],["Felidae","猫科","family","Animalia"],
      ["Panthera","豹属","genus","Animalia"],["Oryza","稻属","genus","Plantae"],
      ["Rhododendron","杜鹃花属","genus","Plantae"],
    ]) {
      const latin=catalog.resolve({name,rank,kingdom});
      const chinese=catalog.resolve({name:zh,rank,kingdom});
      assert.equal(latin.status,"unique",name);
      assert.equal(chinese.status,"unique",zh);
      assert.equal(latin.node.taxonId,chinese.node.taxonId);
      assert.equal(catalog.displayName(latin.node.taxonId),zh);
    }
  }
  assert.equal((await resolveIdentification(catalog,input("Tritodynamia horvathi",{authority:"Nobili, 1800"}))).status,"observation");
  const fungus = await encounter("Cladosporium caricicola",{taxonomy:{kingdom:"Fungi"}});
  assert.equal(fungus.taxonId,(await encounter("Cladosporium herbarum",{taxonomy:{kingdom:"Fungi"}})).taxonId);
  assert.equal(fungus.card.state,"merge-grade-conflict");
  assert.equal(fungus.card.grade,null);
  assert.equal((await encounter("Tylototriton daloushanensis")).displayName,"大娄山疣螈");
  const row = (id,name,props={},extra={}) => ({
    id,ownerId:"owner-a",photoId:"photo-"+id,revision:1,observedAtMs:Number(id),
    historicalGrade:"UR",legacyKey:name,identification:input(name,props),sharedWith:["group"],...extra,
  });
  const observations = [
    row("1","Cervus albirostris"),
    row("2","Przewalskium albirostre",{},{chosenCover:true,historicalGrade:"R"}),
    row("3","Canis lupus"),
    row("4","Canis lupus",{domesticated:true,dom_evidence_zh:"犬型"}),
    row("5","Oryza sativa",{taxonomy:{kingdom:"Plantae"}}),
    row("6","Oryza sativa subsp. indica",{taxonomy:{kingdom:"Plantae"},finest_reliable_rank:"subspecies"}),
    row("7","Imaginary unknown"), row("8","Cladosporium caricicola",{taxonomy:{kingdom:"Fungi"}}),
  ];
  const a=await rehearseCollection(catalog,observations);
  const b=await rehearseCollection(catalog,[...observations].reverse().concat(observations));
  assert.deepEqual(b,a);
  assert.equal(a.rewardsIssued,0);
  assert.equal(a.history.length,8);
  assert.equal(a.cards.length,6);
  assert.equal(a.cards[0].coverPhotoId,"photo-2");
  assert.equal(a.cards[0].firstSeenMs,1);
  assert.deepEqual(a.cards[0].observations,["1","2"]);
  assert.equal(a.ownerSpeciesCount,4);
  assert.equal(a.history[1].row.historicalGrade,"R");
  assert.equal(a.sharedContributions[0].values.length,2);
  assert.ok(a.legacyTargets.some(x=>x.values.length===2));
  assert.equal(a.history[6].result.status,"observation");
  assert.ok(a.pendingGrade>=1);
  assert.equal(a.treeCards.find(x=>JSON.parse(x.id)[1]===a.cards[3].taxonId).values.length,2);
  const changed=await rehearseCollection(catalog,[...observations,
    {...observations[0],revision:2,removed:true},{...observations[1],revision:2,sharedWith:[]}]);
  assert.equal(changed.history.length,7);
  assert.equal(changed.cards[0].firstSeenMs,2);
  assert.ok(!changed.sharedContributions.some(x=>JSON.parse(x.id)[1]===a.cards[0].taxonId));
  console.log("OK",catalog.version,"Chinese name + scientific name, author variants, alias conflict, replay and withdrawal");
} finally { db.close(); }
