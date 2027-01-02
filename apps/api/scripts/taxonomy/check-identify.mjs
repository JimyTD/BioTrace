// From apps/api: tsx scripts/taxonomy/check-identify.mjs [taxonomy-v2 taxonomy-v3-cn]
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { mockIdentifyResult } from "../../src/identify/mock.ts";
import { Catalogue } from "../../src/taxonomy/catalogue.ts";
import { resolveIdentification } from "../../src/taxonomy/identify.ts";

const mock = mockIdentifyResult({ imagePath: "offline", mimeType: "image/jpeg" });
const photo = (scientific_name, extra = {}) => ({
  ...mock, scientific_name, common_name_zh: "", taxonomy: { kingdom: "Animalia" }, ...extra,
});
const plant = (name, extra = {}) => photo(name, { taxonomy: { kingdom: "Plantae" }, ...extra });

async function check(catalogue) {
  const run = (input, review) => resolveIdentification(catalogue, input, review);
  const resolved = async (input, review) => {
    const result = await run(input, review);
    assert.equal(result.status, "resolved", JSON.stringify(result));
    assert.equal(result.original, input);
    assert.equal(result.lineage.at(-1).taxonId, result.taxonId);
    assert.equal(result.card.identity, result.identity);
    assert.ok(result.displayName);
    return result;
  };
  const sparrow = await resolved(mock);
  assert.equal(sparrow.name, "Passer montanus");
  assert.equal(sparrow.rank, "species");
  for (const input of [
    photo("Imaginary unknown"), photo("Animalia"), photo("Homo sapiens"),
    photo("Canis lupus", { eligibility: "not_collectible" }),
    photo("Canis lupus", { subject_kind: "specimen" }),
    photo("Canis lupus", { taxonomy: {} }),
    photo("Panthera tigris", { taxonomy: { kingdom: "Animalia", genus: "Canis" } }),
    photo("Canis lupus", { authority: "Unknown, 1900" }),
    photo("Imaginary unknown", { alternatives: ["Canis lupus"] }),
    photo("Panthera tigris", { finest_reliable_rank: "genus" }),
    photo("Carnivora", { finest_reliable_rank: "order" }),
  ]) {
    const result = await run(input);
    assert.equal(result.status, "observation");
    assert.equal(result.taxonId, null);
    assert.equal(result.card, null);
    assert.equal(result.original, input);
  }
  const deer = await resolved(photo("Cervus albirostris", { alternatives: ["Przewalskium albirostre"] }));
  assert.equal(deer.taxonId, (await resolved(photo("Przewalskium albirostre"))).taxonId);
  assert.equal(deer.review.calls, 0);
  const fly = await resolved(photo("Ormosia formosana"));
  const tree = await resolved(plant("Ormosia formosana"));
  assert.notEqual(fly.taxonId, tree.taxonId);
  assert.equal((await resolved(plant("", { common_name_zh: "台湾红豆" }))).taxonId, tree.taxonId);
  assert.ok(fly.lineage.some(n => n.rank === "subgenus"));
  const subgenus = await resolved(photo("Ormosia (Ormosia)", { finest_reliable_rank: "亚属" }));
  assert.equal(subgenus.taxonId, fly.lineage.find(n => n.rank === "subgenus").taxonId);
  assert.equal(subgenus.speciesId, null);

  const wolf = await resolved(photo("Canis lupus Linnaeus, 1758", { domesticated: null }));
  const dog = await resolved(photo("", { common_name_zh: "家犬", domesticated: true, dom_evidence_zh: "犬型" }));
  assert.equal(wolf.taxonId, dog.taxonId);
  assert.deepEqual([wolf.identity, dog.identity], ["O", "D"]);
  assert.equal(dog.displayName, catalogue.displayName(dog.taxonId, "D"));
  assert.equal(wolf.displayName, catalogue.displayName(wolf.taxonId, "O"));
  assert.equal(dog.encounterPolicy[0].basis, "domestic");
  const cat = await resolved(photo("Felis catus", { domesticated: null }));
  assert.equal(cat.identity, "D"); // dedicated domestic node
  const fungus = await resolved(photo("Pleurotus eryngii", {
    taxonomy: { kingdom: "Fungi" }, domesticated: true,
  }));
  assert.equal(fungus.identity, "O");
  const tiger = await resolved(photo("Panthera tigris", { notes: "动物园，圈养", lat: 30 }));
  const wild = await resolved(photo("虎", { notes: "野外", lat: 45 }));
  assert.deepEqual(tiger.card, wild.card);
  assert.equal(tiger.identity, "O");
  const withheld = Object.create(catalogue);
  withheld.resolve = query => query.name === "Pending alias"
    ? { status: "ambiguous", candidates: [catalogue.node(tiger.taxonId)] }
    : catalogue.resolve(query);
  const pending = await resolveIdentification(withheld, photo("Pending alias"));
  assert.equal(pending.status, "observation"); // single unconfirmed alias is not a unique match
  const genus = await resolved(photo("Panthera tigris", {
    finest_reliable_rank: "属", taxonomy: { kingdom: "Animalia", genus: "Panthera", species: "Panthera tigris" },
  }));
  assert.equal(genus.rank, "genus");
  const parent = await resolved(photo("Unknown", {
    taxonomy: [{ rank: "kingdom", name: "Animalia" }, { rank: "subfamily", name_la: "Pantherinae" }],
  }));
  assert.equal(parent.rank, "subfamily");
  assert.equal(parent.method, "ancestor");
  const uncertain = await resolved(photo("Panthera tigris", { alternatives: ["Panthera leo"] }));
  assert.equal(uncertain.taxonId, genus.taxonId);
  assert.equal(uncertain.review.calls, 0);

  const rice = await resolved(plant("Oryza sativa", { domesticated: true }));
  assert.equal(rice.identity, "O");
  const indica = await resolved(plant("Oryza sativa ssp. indica", { finest_reliable_rank: "亚种" }));
  const japonica = await resolved(plant("Oryza sativa japonica", { finest_reliable_rank: "subspecies" }));
  assert.notEqual(indica.taxonId, japonica.taxonId);
  assert.deepEqual([rice.speciesId, indica.speciesId, japonica.speciesId], Array(3).fill(rice.taxonId));
  const finer = ["籼稻", "粳稻"].map(name_zh => ({ rank: "subspecies", name_zh }));
  const refine = { choose: options => options.find(x => x.name.endsWith("indica")).number };
  const single = await resolved(plant("Oryza sativa", { alternatives: finer.slice(0, 1) }), refine);
  assert.equal(single.review.calls, 0);
  assert.equal(single.taxonId, rice.taxonId);
  const pair = plant("Oryza sativa", { alternatives: finer });
  assert.equal((await resolved(pair, refine)).taxonId, indica.taxonId);
  assert.equal((await resolved(pair, { choose: () => 0 })).taxonId, rice.taxonId);
  assert.equal((await resolved(plant("", { common_name_zh: "籼稻", finest_reliable_rank: "ssp" }))).taxonId,
    indica.taxonId);
  const choice = photo("Panthera tigris", {
    taxonomy: { kingdom: "Animalia", species: { la: "Panthera leo" } },
    alternatives: ["Panthera leo", "虎", { name: "Panthera tigris" }, "Canis lupus"],
  });
  let calls = 0;
  const lion = await resolved(choice, { choose(options) {
    calls++;
    assert.equal(options.length, 2);
    assert.ok(options.every(x => !("grade" in x || "taxonId" in x || "card" in x)));
    return options.find(x => x.name === "Panthera leo").number;
  } });
  assert.equal(calls, 1);
  assert.equal(lion.name, "Panthera leo");
  assert.equal(lion.method, "review");
  for (const [outcome, choose] of [
    ["invalid", () => 999], ["invalid", () => tiger.taxonId], ["unsure", () => "unsure"],
    ["error", async () => { throw new Error("offline"); }], ["timeout", () => new Promise(() => {})],
  ]) {
    const result = await resolved(choice, { choose, timeoutMs: 10 });
    assert.equal(result.review.calls, 1);
    assert.equal(result.review.outcome, outcome);
    assert.equal(result.taxonId, genus.taxonId);
  }
  assert.equal((await run(choice, { choose: () => "none" })).status, "observation");
  const ungraded = Object.create(catalogue);
  ungraded.inspectCard = (id, form) => {
    const card = catalogue.inspectCard(id, form);
    return card && { ...card, grade: null, state: "ungraded" };
  };
  const missing = await resolveIdentification(ungraded, photo("Canis lupus", { domesticated: true }));
  assert.equal(missing.identity, "D");
  assert.equal(missing.card.grade, null);
  assert.equal(missing.taxonId, wolf.taxonId);
  return [sparrow, deer, fly, tree, subgenus, wolf, dog, tiger, genus, parent, rice, indica, japonica];
}

const args = process.argv.slice(2);
if (!args.length && process.env.BIOTRACE_CATALOGUE_DRAFT) args.push(process.env.BIOTRACE_CATALOGUE_DRAFT);
let tested = 0;
let v2Samples;
for (const draft of args.length ? args : ["taxonomy-v2", "taxonomy-v3-cn"]) {
  assert.match(draft, /^taxonomy-[A-Za-z0-9_-]+$/);
  const path = fileURLToPath(new URL("../out/" + draft + "/catalogue.sqlite", import.meta.url));
  if (!args.length && !existsSync(path)) {
    console.log("SKIP", draft, "catalogue.sqlite missing");
    // Before name/grade import, only check ID and lineage stability on the independent backbone.
    const backbone = fileURLToPath(new URL("../out/" + draft + "/backbone.sqlite", import.meta.url));
    if (draft === "taxonomy-v3-cn" && v2Samples && existsSync(backbone)) {
      const db = new DatabaseSync(backbone, { readOnly: true });
      try {
        const next = new Catalogue(db, { preview: true });
        for (const sample of v2Samples) {
          const node = next.node(sample.taxonId);
          assert.equal(node.rank, sample.rank);
          assert.equal(node.speciesId, sample.speciesId);
          assert.deepEqual(next.lineage(node.taxonId).map(n => n.taxonId), sample.lineage.map(n => n.taxonId));
        }
        console.log("OK", next.version, "backbone only,", v2Samples.length, "observations");
      } finally {
        db.close();
      }
    }
    continue;
  }
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const catalogue = new Catalogue(db, { preview: true });
    const samples = await check(catalogue);
    if (draft === "taxonomy-v3-cn" && v2Samples) {
      assert.deepEqual(samples.map(x => x.taxonId), v2Samples.map(x => x.taxonId));
      assert.deepEqual(samples.map(x => x.speciesId), v2Samples.map(x => x.speciesId));
    }
    if (draft === "taxonomy-v2") v2Samples = samples;
    console.log("OK", draft, catalogue.version, "offline identification");
    tested++;
  } finally {
    db.close();
  }
}
assert.ok(tested > 0, "No local preview available");
