// Status labels remain independent of the offline grade and the location of a photo.
import assert from "node:assert/strict";
import { lookupListed, statusTagsFrom } from "../src/rarity/cn-status.js";
import { normalizeStoredCountryCode } from "../src/settle/geo/iso3166.js";

assert.equal(normalizeStoredCountryCode("HK"), "CN");
assert.equal(normalizeStoredCountryCode("TW"), "CN");
for (const countryCode of ["JP", "CN", null]) {
  for (const [scientificName, level] of [
    ["Grus japonensis", "class_i"], ["Canis lupus", "class_ii"],
    ["Passer montanus", "sanyou"], ["Psephurus gladius", "extinct"],
  ] as const) {
    const listed = lookupListed({ scientificName, countryCode });
    assert.equal(listed.level, level);
    assert.ok(statusTagsFrom(listed).includes(level));
  }
}
for (const scientificName of ["Anabarilius macrolepis", "Cyprinus yilongensis"]) {
  assert.ok(statusTagsFrom(lookupListed({ scientificName })).includes("extinct"));
}
for (const scientificName of ["Lipotes vexillifer", "Acipenser dabryanus"]) {
  assert.ok(!statusTagsFrom(lookupListed({ scientificName })).includes("extinct"));
}
console.log("OK independent status labels");
