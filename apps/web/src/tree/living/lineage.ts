// Input: existing TreeNode. No writes to the taxonomy and no dependence on
// traversal, language, sibling order, account, collection size or zoom level.
import { KINGDOM_VIS } from "../geom";

import type { TreeNode } from "../treeModel";
type Field = "warmth" | "leafWidth" | "relief" | "distance" | "breeze" | "exposure" | "silhouette";
type Profile = Record<Field, number> & {
  slot: number;
  center: number;
  limit: number;
  offset: number;
  light: number;
  chroma: number;
  H: number;
  base: number[][];
  highlight: number[][];
  shadow: number[][];
  mask: number;
  swatch: string;
};
export const kingdoms = Object.keys(KINGDOM_VIS);
// Art direction for the eight established kingdom slots, in OKLCH.
// Parameters: central hue, maximum cumulative offset, midtone chroma.
const bounds = [
  [221, 33, 0.112],
  [143, 24, 0.116],
  [58, 23, 0.133],
  [93, 11, 0.096],
  [337, 26, 0.104],
  [204, 17, 0.047],
  [74, 16, 0.056],
  [267, 0, 0.011],
];
const memo = new WeakMap<TreeNode, Profile>();
export function random(key: string) {
  let seed = 449;
  for (const c of key) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
function color(L: number, C: number, H: number) {
  const a = C * Math.cos((H * Math.PI) / 180),
    b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}
// Reduce chroma in saturated shadows instead of clipping individual channels.
function rgb(L: number, C: number, H: number) {
  let v = color(L, C, H);
  for (let j = 0; j < 24 && v.some((x) => x < 0 || x > 1); j++) v = color(L, (C *= 0.88), H);
  return v.map((x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055));
}
const clamp = (x: number) => Math.min(1, Math.max(-1, x));
function ramp(h: number, c: number, light: number) {
  return [0.308, 0.46, 0.637, 0.785, 0.914].map((l, i) =>
    rgb(l + light * [0.36, 0.8, 1, 0.7, 0.4][i], c * [0.63, 0.91, 1, 0.81, 0.38][i], h),
  );
}
export function lineage(node: TreeNode): Profile {
  if (memo.has(node)) return memo.get(node)!;
  const p = node.parent && node.parent.lvl >= 0 ? lineage(node.parent) : null;
  const slot = p?.slot ?? kingdoms.indexOf(node.kingdom || node.la);
  const [center, limit, sat] = bounds[slot] ?? [205, 9, 0.04];
  const next = random(node.id);
  const [colorSeed, valueSeed, saturation, solar, leaf, wind, shape, haze, view, angle] = Array.from(
    { length: 10 },
    () => next() * 2 - 1,
  );
  const spread = [0, 0.8, 0.6, 0.42, 0.31, 0.235, 0.17][node.lvl] ?? 0.15;
  const offset = p ? clamp(0.83 * p.offset + spread * colorSeed) : 0;
  const light = p ? clamp(0.63 * p.light + valueSeed * spread * 1.25) : 0;
  const chroma = p ? clamp(0.68 * p.chroma + saturation * spread) : 0;
  const H = center + offset * limit,
    C = sat * (1 + 0.19 * chroma),
    L = 0.068 * light;
  const field = (key: Field, v: number, weight = 0.52) =>
    p ? clamp(p[key] * weight + v * (1 - weight)) : v * 0.54;
  const warmth = field("warmth", -solar, 0.26);
  const leafWidth = field("leafWidth", leaf);
  const relief = field("relief", shape);
  const distance = field("distance", haze);
  const breeze = field("breeze", wind);
  const exposure = field("exposure", angle, 0.36);
  // These are abstract branch / leaf silhouettes, never species or habitat labels.
  const silhouette = field("silhouette", view, 0.32);
  const mask = Math.max(0, Math.min(3, Math.floor(2 + silhouette * 2)));
  const base = ramp(H, C, L);
  const highlight = ramp(center + clamp(offset - 0.16) * limit, C * 0.9, L + 0.058);
  const shadow = ramp(center + clamp(offset + 0.12) * limit, C * 0.83, L - 0.053);
  const result = {
    slot,
    center,
    limit,
    offset,
    light,
    chroma,
    H,
    base,
    highlight,
    shadow,
    warmth,
    leafWidth,
    relief,
    distance,
    breeze,
    exposure,
    silhouette,
    mask,
    swatch: "rgb(" + base[2].map((v) => Math.round(v * 255)).join(",") + ")",
  };
  memo.set(node, result);
  return result;
}
