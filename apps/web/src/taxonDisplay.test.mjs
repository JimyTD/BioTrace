// Run from apps/web with the workspace tsx binary. All records are in memory.
import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { rememberObservation } from "./pageCache.ts";
import Detail from "./pages/ObservationDetailPage.tsx";
import {
  buildSpeciesFuse, catalogDiversity, filterSpecies, indexSpecies, petToIndexRow,
  sortSpecies, speciesEntryName, wildToIndexRow,
} from "./speciesSearch.ts";
import { observationDisplay, taxonDisplay, taxonRankLabel, taxonomyRows } from "./taxonDisplay.ts";

const id = n => "bt_" + n.toString(16).padStart(24, "0");
const node = (n, rank, name, displayName, speciesId = null) => ({ taxonId: id(n), rank, name, displayName, speciesId });
const genus = node(1, "genus", "Oryza", "稻属");
const subgenus = node(2, "subgenus", "Oryza (Oryza)", "稻亚属");
const species = node(3, "species", "Oryza sativa", "稻", id(3));
const indica = node(4, "subspecies", "Oryza sativa subsp. indica", "籼稻", id(3));
const japonica = node(5, "subspecies", "Oryza sativa subsp. japonica", "粳稻", id(3));
const parents = [genus, subgenus, species];
const bt = { ...indica, identity: "O", version: "fixture", gradeVersion: "fixture", lineage: [...parents, indica] };
const obs = {
  id: "observation", userId: "owner", tripId: "trip", status: "settled", rarity: "UR",
  commonName: "旧称", scientificName: "Original name", finestReliableRank: "genus",
  taxonKey: bt.taxonId, catalogTaxon: bt, taxonomy: { species: { name_zh: "旧种", name_la: null } },
  displayUrl: "/display.jpg", originalUrl: "/private-original.jpg", domEvidenceZh: "private-evidence",
};
const entry = { id: "card", taxonKey: id(4), scientificName: obs.scientificName, taxonomy: { bt }, rarity: "UR" };

test("rank titles stay Chinese even when the scientific name has no Chinese equivalent", () => {
  const fish = node(22, "gigaclass", "Actinopterygii", "Actinopterygii");
  const rows = taxonomyRows(null, { ...fish, lineage: [
    node(21, "parvphylum", "Osteichthyes", "Osteichthyes"), fish,
  ] });
  assert.deepEqual(rows.map(row => [taxonRankLabel(row.rank), row.primary]), [
    ["小门", "Osteichthyes"], ["巨纲", "Actinopterygii"],
  ]);
  for (const [rank, label] of Object.entries({
    epifamily: "领科", infratribe: "下族", megaclass: "高纲", nanorder: "微目",
    other: "其他阶元", realm: "病毒域", subterclass: "小纲",
    "section botany": "组", "subsection_botany": "亚组",
    "section zoology": "派", "Subsection-Zoology": "亚派",
    " GIGA_CLASS ": "巨纲", 部: "门", 亚科: "亚科", future_rank: "未知",
  })) assert.equal(taxonRankLabel(rank), label, rank);
});

test("accepted names, full lineage and old seven-rank records", () => {
  const names = observationDisplay(obs);
  assert.equal(names.title, indica.displayName);
  assert.equal(names.scientificLine, obs.scientificName);
  assert.equal(names.accepted, indica.name);
  assert.equal(taxonRankLabel(names.rank), "亚种");
  assert.equal(taxonDisplay({ catalogTaxon: { ...bt, displayName: "" } }).title, indica.name);
  const rows = taxonomyRows(obs.taxonomy, bt);
  assert.deepEqual(rows.map(row => taxonRankLabel(row.rank)), ["属", "亚属", "种", "亚种"]);
  assert.deepEqual(taxonomyRows(null, { ...bt, lineage: parents }), rows);
  assert.equal(taxonomyRows(obs.taxonomy)[0].primary, "旧种");
  assert.equal(speciesEntryName({ taxonKey: "Legacy name" }), "Legacy name");
  assert.equal(speciesEntryName({ taxonKey: id(1), commonName: id(2), scientificName: id(3) }, "?"), "?");
});

test("search by names, pinyin and parents, keep homonyms and identities separate", () => {
  const wild = wildToIndexRow(entry);
  const pet = petToIndexRow({ ...entry, taxonomy: { bt: { ...bt, identity: "D" } }, rarity: "XR" });
  assert.notEqual(wild.rowKey, pet.rowKey);
  assert.equal(wild.href, "/collection/species/card");
  assert.equal(pet.href, "/collection/species/pet/card");
  const rows = [wild, pet].map(indexSpecies);
  const fuse = buildSpeciesFuse(rows);
  for (const q of ["籼稻", "xiandao", "稻亚属", indica.name, obs.scientificName]) {
    assert.equal(filterSpecies(rows, fuse, q).length, 2, q);
  }
  assert.equal(filterSpecies(rows, fuse, id(4)).length, 0);
  assert.deepEqual(sortSpecies(rows, "rarity").map(row => row.rarity), ["XR", "UR"]);
  const homonyms = [6, 7].map(n => indexSpecies(wildToIndexRow({
    id: "card-" + n, taxonKey: id(n), taxonomy: { bt: {
      ...bt, ...node(n, "species", "Ormosia formosana", "", id(n)), lineage: [],
    } },
  })));
  assert.equal(filterSpecies(homonyms, buildSpeciesFuse(homonyms), "Ormosia formosana").length, 2);
});

test("two subspecies count as one species, higher ranks do not create species", () => {
  const rows = [indica, japonica, genus].map(part => wildToIndexRow({
    id: part.name, taxonKey: part.taxonId, taxonomy: { bt: { ...bt, ...part, lineage: [] } },
  }));
  assert.deepEqual(catalogDiversity(rows), { species: 1, subspecies: 2 });
  assert.equal(catalogDiversity([...rows, wildToIndexRow({ ...entry, taxonomy: null })]), null);
});

test("shared detail renders the public snapshot only, including on a pending cache hit", () => {
  const render = () => renderToStaticMarkup(h(MemoryRouter, { initialEntries: ["/observations/observation"] },
    h(Routes, null, h(Route, { path: "/observations/:id", element: h(Detail, { userId: "viewer" }) }))));
  rememberObservation(obs);
  const markup = render();
  for (const text of ["籼稻", "亚属", "亚种", indica.name, obs.scientificName, "UR", obs.displayUrl]) {
    assert.ok(markup.includes(text), text);
  }
  assert.doesNotMatch(markup, /bt_[0-9a-f]{24}|private-|旧种|旧称/);
  rememberObservation({ ...obs, status: "pending_settle" });
  assert.doesNotMatch(render(), /籼稻|Oryza|UR|private-|Original name/);
});
