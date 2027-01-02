// tsx check-zh.mjs [path/to/catalogue.sqlite] -- offline, read-only.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { Catalogue } from "../../src/taxonomy/catalogue.ts";

const draft = process.env.BIOTRACE_CATALOGUE_DRAFT || "taxonomy-v3-cn";
assert.match(draft, /^taxonomy-[A-Za-z0-9_-]+$/);
const target = process.argv[2] ?? fileURLToPath(new URL("../out/" + draft + "/catalogue.sqlite", import.meta.url));
const db = new DatabaseSync(target, { readOnly: true });
try {
  const catalogue = new Catalogue(db, { preview: true });
  const unique = (name, rank, kingdom) => {
    const hit = catalogue.resolve({ name, rank, kingdom });
    assert.equal(hit.status, "unique", name);
    return hit.node;
  };
  const wolf = unique("Canis lupus", "species", "Animalia");
  assert.equal(catalogue.displayName("missing-taxon"), null);
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='display_zh_name'").get()) {
    assert.match(catalogue.version, /(?:preview-|v)2$/);
    assert.deepEqual(catalogue.chineseNames(wolf.taxonId), []);
    assert.equal(catalogue.displayName(wolf.taxonId), wolf.name);
    console.log("OK V2 scientific fallback", catalogue.version);
  } else {
    for (const [latin, rank, kingdom, ordinary, domestic] of [
      ["Animalia", "kingdom", "Animalia", "动物界"],
      ["Mammalia", "class", "Animalia", "哺乳纲"],
      ["Canis lupus", "species", "Animalia", "狼", "家犬"],
      ["Sus scrofa", "species", "Animalia", "野猪", "家猪"],
      ["Oryza sativa", "species", "Plantae", "稻"],
      ["Oryza sativa subsp. indica", "subspecies", "Plantae", "籼稻"],
      ["Oryza sativa subsp. japonica", "subspecies", "Plantae", "粳稻"],
    ]) {
      const node = unique(latin, rank, kingdom);
      assert.equal(catalogue.displayName(node.taxonId), ordinary);
      if (domestic) {
        assert.equal(catalogue.displayName(node.taxonId, "D"), domestic);
        assert.equal(unique(domestic, rank, kingdom).taxonId, node.taxonId);
      }
      assert.equal(catalogue.node(node.taxonId).name, latin);
    }
    if (catalogue.version.endsWith("-zh1")) {
      for (const [name,preferred,alias] of [["Prunus persica","桃","新疆桃"],
        ["Styphnolobium japonicum","槐","曲阜苦参"]]) {
        const node=unique(name,"species","Plantae");
        assert.equal(catalogue.displayName(node.taxonId),preferred);
        assert.ok(catalogue.chineseNames(node.taxonId).some(x=>x.label===alias));
        assert.equal(unique(alias,"species","Plantae").taxonId,node.taxonId);
      }
    }
    const fallback = db.prepare("SELECT taxon_id,canonical FROM taxon t WHERE NOT EXISTS " +
      "(SELECT 1 FROM display_zh_name n WHERE n.taxon_id=t.taxon_id) LIMIT 1").get();
    assert.equal(catalogue.displayName(fallback.taxon_id), fallback.canonical);
    const invalid = db.prepare("SELECT n.* FROM display_zh_name n LEFT JOIN alignment a USING(source,external) " +
      "WHERE a.taxon_id IS NOT n.taxon_id OR NOT EXISTS (SELECT 1 FROM name_index i WHERE " +
      "i.lookup=n.lookup AND i.taxon_id=n.taxon_id AND i.role='vernacular') LIMIT 1").get();
    assert.equal(invalid, undefined);
    console.log("OK Chinese display, provenance, lookup, forms, subranks and fallback", catalogue.version);
  }
} finally {
  db.close();
}
