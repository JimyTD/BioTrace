// Run from the repository root. Synthetic cards only, no server or database.
// pnpm --filter @biotrace/api exec tsx --tsconfig ../web/tsconfig.json ../web/src/tree/catalogTree.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { Children, createElement, isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { acceptedScientificIfDifferent } from "../api.ts";
import { CollectionTreeIndex } from "../components/CollectionTreeIndex.tsx";
import {
  RANKS, batchKids, buildSpeciesTree, chainOf, collectEntries, isTreeLeaf, labelOf,
  recordName, resolveTreeNode, toTreeCollectible,
} from "./treeModel.ts";
import { countOf, treeSession } from "./living/model.ts";
import { makeScene, planBranches } from "./living/scene.ts";

const id = i => "bt_" + i.toString(16).padStart(24, "0");
const node = (i, rank, name, displayName = name, speciesId = rank === "species" ? id(i) : null) =>
  ({ taxonId: id(i), rank, name, displayName, speciesId });
const plants = node(1, "kingdom", "Plantae", "植物界");
const animals = node(2, "kingdom", "Animalia", "动物界");
const rice = [
  plants, node(3, "phylum", "Tracheophyta"), node(4, "class", "Liliopsida"),
  node(5, "subclass", "TestSubclass"), node(6, "order", "Poales"), node(7, "family", "Poaceae"),
  node(8, "subfamily", "Oryzoideae"), node(9, "tribe", "Oryzeae"),
  node(10, "genus", "Oryza"), node(11, "subgenus", "Oryza (Oryza)"),
  node(12, "species", "Oryza sativa", "亚洲栽培稻"),
];
const indica = node(13, "subspecies", "Oryza sativa subsp. indica", "籼稻", id(12));
const japonica = node(14, "subspecies", "Oryza sativa subsp. japonica", "粳稻", id(12));

function card(lineage, identity = "O", sightingCount = 1) {
  const leaf = lineage.at(-1);
  const bt = { version: "fixture", gradeVersion: "test", identity, ...leaf, lineage };
  const taxonomy = Object.fromEntries(RANKS.map(rank => {
    const part = lineage.find(n => n.rank === rank);
    return [rank, { name_la: part?.name ?? null, name_zh: part?.displayName ?? null }];
  }));
  return toTreeCollectible({
    id: "card-" + leaf.taxonId + identity, taxonKey: leaf.taxonId, commonName: null,
    scientificName: "Original identification", taxonomy: { ...taxonomy, bt },
    coverDisplayUrl: "/display/" + identity, sightingCount,
  }, identity === "D" ? "pet" : "wild");
}
const index = (tree, focusId) => renderToStaticMarkup(createElement(CollectionTreeIndex, {
  tree, focusId, onFocusChange() {}, onOpenEntry() {},
}));

test("one subspecies remains visible, reachable and separate from its species", () => {
  const one = card([...rice, indica], "O", 2);
  const tree = buildSpeciesTree([one]);
  const leaf = tree.byId.get(id(13));
  const species = tree.byId.get(id(12));
  assert.deepEqual(chainOf(leaf).map(n => n.id), [...rice, indica].map(n => n.taxonId));
  assert.equal(isTreeLeaf(species), false);
  assert.equal(isTreeLeaf(leaf), true);
  assert.equal(species.own.length, 0);
  assert.equal(species.got, 1);
  assert.equal(countOf(species), "1 亚种");
  assert.equal(countOf(tree.byId.get(id(10))), "1 亚属");
  assert.equal(countOf(tree.byId.get(id(7))), "1 亚科");
  assert.equal(tree.root.ch.length, 8);
  assert.equal(tree.root.sightingCount, 2);
  assert.equal(tree.root.subspeciesCount, 1);
  assert.equal(tree.root.speciesCount, 1);
  assert.deepEqual(treeSession(tree).route(tree.root).path.map(n => n.id), chainOf(leaf).map(n => n.id));
  for (const n of chainOf(leaf).slice(1)) {
    assert.equal(planBranches(n.parent).filter(s => s.node === n).length, 1);
  }
  const scene = makeScene(species, { bake(parts) {
    assert.ok(parts.every(p => p.every(Number.isFinite)));
    return { free() {}, draw() {} };
  } });
  assert.equal(scene.targets[0].node, leaf);
  assert.ok(scene.point(scene.targets[0], 0).every(Number.isFinite));
  scene.free();
  const html = index(tree, "6:Oryza sativa");
  assert.match(html, /籼稻/);
  assert.match(html, /亚种/);
  assert.match(html, /本级收录 0 项/);
  assert.doesNotMatch(html, /bt_[a-f0-9]{24}|Original identification/);
  assert.match(index(tree, id(10)), /亚属/);
  assert.match(index(tree, id(7)), /亚科/);
});

test("direct, descendant, species and encounter counts do not inflate one another", () => {
  const first = card([...rice, indica], "O", 3);
  const second = card([...rice, japonica]);
  second.taxonomy.bt.lineage = rice; // also accept ancestors without self
  const own = card(rice);
  const tree = buildSpeciesTree([second, own, first, first, card(rice.slice(0, 7))]);
  const species = tree.byId.get(id(12));
  assert.equal(tree.totalGot, 4);
  assert.equal(species.own.length, 1);
  assert.equal(species.got, 3);
  assert.equal(species.speciesCount, 1);
  assert.equal(species.subspeciesCount, 2);
  assert.equal(species.sightingCount, 5);
  assert.equal(collectEntries(species)[0].id, own.id);
  assert.equal(tree.root.speciesCount, 1);
  assert.equal(tree.root.sightingCount, 6);
  assert.equal(tree.byId.get(id(8)).own.length, 1);
  assert.match(index(tree, species.id), /1 种 · 2 亚种 · 遇见 5 次/);
});

test("static tree opens the actual child ID, then its own collection card", () => {
  const one = card([...rice, indica]);
  const tree = buildSpeciesTree([one]);
  let focusId = "6:Oryza sativa", opened;
  function clickMatching(predicate) {
    const view = CollectionTreeIndex({
      tree, focusId, onFocusChange(key) { focusId = key; }, onOpenEntry(item) { opened = item; },
    });
    function find(el) {
      if (!isValidElement(el)) return;
      if (el.type === "button" && predicate(el)) return el;
      for (const child of Children.toArray(el.props.children)) {
        const button = find(child);
        if (button) return button;
      }
    }
    const button = find(view);
    assert.ok(button);
    button.props.onClick();
  }
  clickMatching(el => el.props.className === "field-tree-branch");
  assert.equal(focusId, indica.taxonId);
  clickMatching(el => Children.toArray(el.props.children).includes("籼稻"));
  assert.equal(opened.id, one.id);
  assert.equal(opened.track, "wild");
});

test("a domain above the kingdom keeps every branch reachable", () => {
  const domain = node(30, "domain", "Eukaryota");
  const tree = buildSpeciesTree([card([domain, ...rice])]);
  const scene = makeScene(tree.root, { bake() { return { free() {}, draw() {} }; } });
  assert.equal(scene.targets.length, tree.root.ch.length);
  assert.ok(scene.targets.some(s => s.node.id === domain.taxonId));
  assert.equal(resolveTreeNode(tree, "0:Plantae").parent.id, domain.taxonId);
  assert.match(index(tree, null), /Eukaryota/);
  scene.free();
});

test("domestic and ordinary cards share a taxon but keep both names, tracks and covers", () => {
  const wolf = node(21, "species", "Canis lupus", "狼");
  const dog = { ...wolf, displayName: "家犬" };
  const wild = card([animals, wolf]);
  const pet = card([animals, dog], "D", 2);
  for (const pair of [[wild, pet], [pet, wild]]) {
    const tree = buildSpeciesTree(pair);
    const parent = tree.byId.get(wolf.taxonId);
    assert.equal(labelOf(parent), "狼");
    assert.equal(parent.speciesCount, 1);
    assert.equal(parent.sightingCount, 3);
    assert.deepEqual(parent.own.map(e => [e.track, recordName(e), e.coverDisplayUrl]).sort(),
      [["pet", "家犬", "/display/D"], ["wild", "狼", "/display/O"]]);
    assert.match(index(tree, parent.id), /家犬/);
  }
});

test("old keys and paths survive inserted ranks, ambiguous homonyms stay separate", () => {
  const old = card([...rice.slice(0, 10), node(22, "species", "Oryza rufipogon")]);
  delete old.taxonomy.bt;
  delete old.sightingCount;
  old.taxonKey = "Oryza rufipogon";
  const mixed = buildSpeciesTree([old, card(rice)]);
  assert.equal(resolveTreeNode(mixed, "3:Poales").id, id(6));
  assert.equal(resolveTreeNode(mixed, "Plantae/Tracheophyta/Liliopsida/Poales").id, id(6));
  assert.equal(resolveTreeNode(mixed, "6:Oryza rufipogon").parent.id, id(10));
  assert.equal(mixed.root.speciesCount, 2);
  assert.equal(mixed.root.sightingCount, null);
  const homonyms = buildSpeciesTree([card([plants, node(23, "species", "Ormosia formosana")]),
    card([animals, node(24, "species", "Ormosia formosana")])]);
  assert.equal(homonyms.root.speciesCount, 2);
  assert.equal(resolveTreeNode(homonyms, "6:Ormosia formosana"), undefined);
  assert.equal(resolveTreeNode(homonyms, "Animalia/Ormosia formosana").id, id(24));
  for (const [key, n] of mixed.byId) {
    assert.equal(n.id, key);
    assert.equal(n.parent.ch.filter(c => c === n).length, 1);
  }
});

test("300 children stay navigable across batches including terminal and branching species", () => {
  const many = Array.from({ length: 299 }, (_, i) => card([...rice.slice(0, -1), node(100 + i, "species", "Oryza test" + i)]));
  const wide = buildSpeciesTree([...many, card([...rice, indica])]);
  const parent = wide.byId.get(id(11));
  assert.equal(parent.speciesCount, 300);
  const pages = batchKids(parent.ch, 0).pages;
  const children = Array.from({ length: pages }, (_, i) => batchKids(parent.ch, i).shown).flat();
  assert.equal(new Set(children.map(c => c.id)).size, 300);
  assert.equal(children.filter(isTreeLeaf).length, 299);
  assert.equal(planBranches(parent).length, 300);
});

test("accepted name uses the catalogue, never the internal ID or a duplicate scientific name", () => {
  const raw = { scientificName: "Old name", taxonKey: id(12) };
  const catalogTaxon = card(rice).taxonomy.bt;
  assert.equal(acceptedScientificIfDifferent(raw), null);
  assert.equal(acceptedScientificIfDifferent({ ...raw, catalogTaxon }), "Oryza sativa");
  assert.equal(acceptedScientificIfDifferent({ ...raw, catalogTaxon, scientificName: " oryza SATIVA " }), null);
  assert.equal(acceptedScientificIfDifferent({ ...raw, taxonKey: "Legacy name" }), "Legacy name");
});
