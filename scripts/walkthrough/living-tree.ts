// pnpm --filter @biotrace/api exec tsx ../../scripts/walkthrough/living-tree.ts [--full]
import assert from "node:assert/strict";
import {
  buildSpeciesTree as model,
  chainOf,
  labelOf,
  collectEntries,
  type TreeNode,
} from "../../apps/web/src/tree/treeModel";
import { children, countOf, tourPath, footprintPicker, treeSession } from "../../apps/web/src/tree/living/model";
import { lineage, kingdoms } from "../../apps/web/src/tree/living/lineage";
import { planBranches, makeScene, footprintCount } from "../../apps/web/src/tree/living/scene";
import type { Renderer } from "../../apps/web/src/tree/living/renderer";
import { samples } from "../../apps/web/src/dev/field-tour/model";
import { collectible } from "../../apps/web/src/dev/field-tour/treeRecords";

const entries = samples.map(collectible);
const clean = model([]),
  full = model(entries),
  reversed = model([...entries].reverse());
assert.equal(clean.realCount, clean.byId.size);
assert.equal(full.totalGot, entries.length);
assert.equal(footprintPicker(clean.byId.values())(clean.root), null);
const pick = footprintPicker(full.byId.values());
const history: TreeNode[] = [];
for (let i = 0; i < 100; i++) {
  const destination = pick(full.root);
  assert.ok(destination && destination.got && destination.parent && !history.includes(destination));
  history.push(destination);
  if (history.length > 5) history.shift();
}
// A record without a photo or Chinese name still lights up its lineage.
const unknownRank = { name_la: null, name_zh: null };
const microbes = model([
  {
    ...entries[0],
    commonName: null,
    coverDisplayUrl: null,
    taxonomy: {
      kingdom: { name_la: "Archaea", name_zh: null },
      phylum: unknownRank,
      class: unknownRank,
      order: unknownRank,
      family: unknownRank,
      genus: unknownRank,
      species: { name_la: "Test archaeon", name_zh: null },
    },
  },
]);
const microPick = footprintPicker(microbes.byId.values());
const destinations = Array.from({ length: 4 }, () => microPick(microbes.root)?.id);
assert.deepEqual(new Set(destinations), new Set(["0:Archaea", "6:Test archaeon"]));
assert.deepEqual(destinations.slice(0, 2), destinations.slice(2));
const only = microbes.byId.get("0:Archaea")!;
const single = footprintPicker([only]);
assert.equal(single(only), only);
assert.equal(single(only), only);
assert.equal(full.root.ch.length, kingdoms.length);
const expandable = [...full.byId.values()].filter((n) => n.ch.length);
assert.equal(collectEntries(full.root).length, entries.length);
const seen = new Set(),
  masks = new Set();
let skipped = 0,
  mixed = 0,
  edges = 0,
  widest = 0;
for (const [id, n] of full.byId) {
  const a = lineage(n);
  const path = chainOf(n);
  assert.equal(n.id, id);
  assert.equal(path.at(-1), n);
  assert.equal(a.slot, kingdoms.indexOf(path[0].la));
  assert.ok(a.slot >= 0 && Math.abs(a.H - a.center) <= a.limit + 1e-8);
  assert.ok([a.base, a.highlight, a.shadow].flat(2).every((x) => Number.isFinite(x) && x >= 0 && x <= 1));
  assert.ok(a.mask >= 0 && a.mask < 4);
  masks.add(a.mask);
  assert.deepEqual(a, lineage(reversed.byId.get(id)!));
  if (clean.byId.has(id)) assert.deepEqual(a, lineage(clean.byId.get(id)!));
  if (n.lvl - n.parent!.lvl > 1) skipped++;
  if (new Set(n.ch.map((c) => c.lvl)).size > 1) mixed++;
  assert.equal(n.got, n.own.length + n.ch.reduce((k, c) => k + c.got, 0));
  if (n.ch.length) {
    const sites = planBranches(n);
    assert.ok(countOf(n));
    widest = Math.max(widest, sites.length);
    assert.equal(sites.length, n.ch.length);
    for (const s of sites) {
      assert.ok(!seen.has(s.node.id));
      seen.add(s.node.id);
      assert.equal(s.node.parent, n);
      assert.equal(s.node, children(n)[s.order]);
      assert.equal(s.k, lineage(s.node).base);
      assert.ok([...s.origin, ...s.p, s.s, s.atLabel, s.lean].every(Number.isFinite));
      edges++;
    }
  }
}
assert.equal(edges + kingdoms.length, full.byId.size);
assert.equal(masks.size, 4);
const source = entries.find((e) => e.track === "pet")!;
const duplicate = { ...source, track: "wild" as const, id: "other", commonName: "wild sample" };
const pair = model([source, duplicate]);
const animals = [...pair.byId.values()].filter((n) => n.own.length);
assert.equal(animals.length, 1);
assert.equal(animals[0].got, 2);
const pairSession = treeSession(pair);
assert.notEqual(pairSession.route(pair.root).item?.track, pairSession.route(pair.root).item?.track);
const session = treeSession(full);
const visited: string[] = [];
for (let i = 0; i < 24; i++) {
  const { path, item } = session.route(full.root);
  assert.ok(item?.coverDisplayUrl && path.at(-1)?.own.includes(item));
  assert.deepEqual(path, chainOf(path.at(-1)!));
  assert.ok(!visited.includes(item.id));
  visited.push(item.id);
  if (visited.length > 5) visited.shift();
}
const aves = full.byId.get("2:Aves")!;
assert.equal(session.route(aves).path[0].parent, aves);
assert.ok(treeSession(clean).route(clean.root).path.length);
assert.equal(treeSession(microbes).route(microbes.root).item, undefined);
assert.equal(labelOf(animals[0]), duplicate.commonName);
assert.deepEqual(lineage(animals[0]), lineage(full.byId.get(animals[0].id)!));
assert.equal(model([{ ...source, taxonomy: null }]).totalGot, 0);
// A fixture whose previously unseen family grows 300 genera. Prove that
// adding one more record leaves all prior identities untouched.
const family = entries.find((e) => e.id === "squirrel")!;
const many = Array.from({ length: 300 }, (_, i) => ({
  ...family,
  id: "mock-" + i,
  taxonKey: "genus-" + i,
  taxonomy: { ...family.taxonomy!, genus: { name_la: "MockGenus" + i, name_zh: null } },
}));
const wide = model(many),
  small = model(many.slice(0, 1));
const first = wide.byId.get("5:MockGenus0")!;
assert.ok(first.parent);
assert.equal(first.parent.ch.length, 300);
assert.deepEqual(lineage(first), lineage(small.byId.get(first.id)!));
const route = tourPath(full.root);
assert.equal(route.length, 7);
assert.equal(route.at(-1).lvl, 6);
assert.ok(route.at(-1).coverUrl);
const mockRenderer: Pick<Renderer, "bake"> = {
  bake(parts, indices) {
    for (const part of parts) {
      assert.equal(part.length % 12, 0);
      assert.ok(part.every(Number.isFinite));
    }
    assert.ok(indices.every((i) => i >= 0 && i < parts[0].length / 12));
    return { draw() {}, free() {} };
  },
};
// Empty, sparse and loaded overviews differ only in the footprint buffer.
function inspect(node: TreeNode) {
  const frames: { tree: Float32Array[]; indices: Uint32Array; stars: number }[] = [];
  const lights: number[][] = [];
  const scene = makeScene(node, {
    bake(parts, idx) {
      for (let i = 0; i < parts[3].length; i += 12) lights.push(parts[3].slice(i, i + 12));
      frames.push({
        tree: parts.slice(0, 3).map((data) => new Float32Array(data)),
        indices: new Uint32Array(idx),
        stars: parts[3].length / 12,
      });
      return { draw() {}, free() {} };
    },
  });
  const sites = scene.targets;
  if (scene.visible) for (const site of sites) scene.point!(site, 0);
  // A hit must resolve to the same owner as the rendered glint, including
  // satellites and the kingdoms sharing a single overview mesh.
  for (const site of sites) {
    const owned = lights.filter((light) => light[7] === site.order);
    assert.equal(owned.length > 0, site.node.got > 0);
    assert.deepEqual(
      owned.map((light) => light.slice(0, 3)),
      (site.glints ?? []).map((g) => g.p),
    );
    assert.ok(owned.every((light) => light[8] > 0 && light[8] < 1));
  }
  const lit = sites
    .filter((s) => s.droplet)
    .map((s) => s.node.id)
    .sort();
  scene.free();
  return { frames, lit };
}
const overview = inspect(clean.root).frames[0],
  filled = inspect(full.root).frames[0];
assert.equal(overview.stars, 0);
assert.ok(filled.stars > 0);
assert.deepEqual(overview.tree, filled.tree);
assert.deepEqual(overview.indices, filled.indices);
assert.equal(footprintCount(0, true), 0);
assert.ok(footprintCount(300, true) <= 12 && footprintCount(300, false) <= 24);
const sampleBranch = full.byId.get("2:Aves")!;
const lanterns = inspect(sampleBranch).lit;
assert.deepEqual(
  lanterns,
  sampleBranch.ch
    .filter((s) => s.got)
    .map((s) => s.id)
    .sort(),
);
assert.equal(inspect(clean.byId.get(sampleBranch.id)!).lit.length, 0);
const exhaustive = process.argv.includes("--full");
const scenes = exhaustive
  ? [full.root, ...expandable, first.parent]
  : [full.root, ...route.slice(0, -1), first.parent, ...full.root.ch];
let reached = 0;
for (const n of scenes) {
  const scene = makeScene(n, mockRenderer);
  assert.equal(scene.targets.length, n.ch.length);
  if (scene.visible) {
    const sites = exhaustive
      ? scene.targets.map((site) => ({ site, q: scene.displacement!(site, scene.circuit ? site.order : 0) }))
      : scene.visible(0);
    for (const { site, q } of sites) {
      assert.ok(scene.point!(site, q).every(Number.isFinite));
      reached++;
    }
  }
  scene.free();
}
console.log({
  backbone: clean.realCount,
  generated: full.byId.size - clean.realCount,
  total: full.byId.size,
  expandable: expandable.length,
  skipped,
  mixed,
  widest,
  masks: masks.size,
  edgesCompared: edges,
  finiteGeometry: scenes.length,
  branchMeshes: reached,
  overviewLights: filled.stars,
  samples: full.totalGot,
  tour: route.map(labelOf),
  wide: first.parent.ch.length,
});
