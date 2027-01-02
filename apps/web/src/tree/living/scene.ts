import type { TreeNode } from "../treeModel";
import type { Renderer, Mesh } from "./renderer";

type Vec = number[];
type Paint = Vec[] | number;
type Curve = (t: number) => Vec;
type Leaf = { p: Vec; flex: number };
export type Site = {
  node: TreeNode;
  p: Vec;
  s: number;
  order: number;
  slot?: number;
  origin?: Vec;
  k?: Vec[];
  alt?: Vec[];
  lean?: number;
  atLabel?: number;
  at?: Curve;
  droplet?: Vec | null;
  glints?: Leaf[];
};
export type Scene = {
  node: TreeNode;
  targets: Site[];
  warmth: number;
  circuit?: boolean;
  visible?: (heading: number) => { site: Site; q: number }[];
  point?: (site: Site, q: number, t?: number) => Vec;
  projectPoint?: (p: Vec, q: number) => Vec;
  displacement?: (site: Site, heading: number) => number;
  bearing?: (heading: number, pitch: number) => { spin: number; sun: number; wind: Vec };
  draw: (
    cam: Vec,
    heading: number,
    pitch: number,
    alpha?: number,
    reveal?: number,
    joining?: Site | null,
    progress?: number,
  ) => void;
  free: () => void;
};
import { lineage, kingdoms, random } from "./lineage";
import { children } from "./model";
// Local coordinates have a portrait-height of 844. A site's frame can be
// nested inside the parent frame long before it fills the viewport.
export const P = (x: number, y: number, z = 0) => [x, y, z],
  base = P(0, 715);
const PI = Math.PI,
  TAU = 2 * PI,
  { sin, cos, pow } = Math;
const add = (p: Vec, q: Vec) => [p[0] + q[0], p[1] + q[1], p[2] + q[2]];
const sub = (p: Vec, q: Vec) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const scale = (p: Vec, s: number) => [p[0] * s, p[1] * s, p[2] * s];
const mix = (p: Vec, q: Vec, t: number) => add(p, scale(sub(q, p), t));
const cross = (p: Vec, q: Vec) => [
  p[1] * q[2] - p[2] * q[1],
  p[2] * q[0] - p[0] * q[2],
  p[0] * q[1] - p[1] * q[0],
];
const unit = (p: Vec) => scale(p, 1 / (Math.hypot(...p) || 1));
const clamp = (t: number) => Math.max(0, Math.min(1, t));
const rgb = (s: string) => [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
// Bark and soil are neutral materials. Foliage receives a lineage ramp.
const colors: Record<number, Vec[]> = {
  5: "2b454b 516568 7d928b b7bfb1 e0dbb8".split(" ").map(rgb),
  6: "554337 805b40 ad8861 cfaf86 ebd9be".split(" ").map(rgb),
};
function hue(k: Paint, t: number) {
  const u = clamp(t) * 3.999,
    i = Math.floor(u);
  const ramp = Array.isArray(k) ? k : colors[k];
  return mix(ramp[i], ramp[i + 1], u - i);
}

function spline(pts: Vec[]) {
  const top = pts.length - 1;
  return (t: number) => {
    const u = t * top,
      i = Math.max(0, Math.min(top - 1, Math.floor(u))),
      v = u - i;
    const a = pts[Math.max(0, i - 1)],
      b = pts[i],
      c = pts[i + 1],
      d = pts[Math.min(top, i + 2)];
    return b.map(
      (x, j) =>
        x +
        0.5 * v * (c[j] - a[j] + v * (2 * a[j] - 5 * x + 4 * c[j] - d[j] + v * (3 * (x - c[j]) + d[j] - a[j]))),
    );
  };
}
export function footprintCount(got: number, near: boolean) {
  if (got <= 0) return 0;
  return Math.min(near ? 12 : 24, Math.ceil((near ? 2.4 : 3.3) * Math.log2(1 + got)));
}
// Branch collars widen at the junction; a small bulge diverts the
// surrounding grain and gives each older bough a distinct profile.
function grainShape(key: string) {
  const r = random("wood/knot/" + key);
  return {
    phase: r() * TAU,
    knot: r() * 0.41 + 0.28,
    width: r() * 0.044 + 0.053,
    side: r() * TAU,
    flare: 0.1 + r() * 0.13,
    amount: 0.13 + r() * 0.13,
  };
}
function shapeAt(form: ReturnType<typeof grainShape>, t: number, angle: number) {
  const dt = (t - form.knot) / form.width;
  const da = angle - form.side;
  const weight = Math.exp(-dt * dt * 0.5 - 3.6 * (1 - cos(da)));
  const turn = angle * 3 + form.phase + 2.8 * t;
  const factor =
    1 + form.flare * pow(1 - t, 6) + form.amount * weight + 0.055 * sin(turn) + 0.041 * sin(form.phase + t * 14.7);
  const slope = 0.165 * cos(turn) - 3.6 * form.amount * weight * sin(da);
  return { factor, slope, weight, da, dt };
}
export function planBranches(node: TreeNode) {
  const total = node.ch.length;
  return children(node).map((nd, i) => {
    const gen = random("branch:" + nd.id),
      lean = (gen() - 0.5) * (total === 1 ? 115 : 72);
    const s = total === 1 ? 0.159 : total <= 3 ? 0.111 : 0.088;
    const p = P((gen() - 0.5) * 79, (total === 1 ? 139 : 171) + gen() * 84, (gen() - 0.5) * 65);
    const origin = sub(p, scale(P(0, 575, 0), s));
    const identity = lineage(nd);
    return {
      node: nd,
      order: i,
      s,
      k: identity.base,
      origin,
      p,
      lean: lean * (1 + 0.26 * identity.relief),
      alt: identity.highlight,
      atLabel: 0.63 + gen() * 0.13,
    };
  });
}
export function makeScene(node: TreeNode, render: Pick<Renderer, "bake">): Scene {
  let rng = random(node.id);
  const r = (a = 0, b = 1) => a + (b - a) * rng();
  let parts: number[][] = [[], [], [], []],
    indices: number[] = [];
  const targets: Site[] = [];
  // 旧总览只有固定八个落点。若名录在界之上另有共同父级，复用可变分叉视图，避免漏枝。
  const near = node.id !== "root" || node.ch.length !== kingdoms.length ||
    !kingdoms.every(name => node.ch.some(child => child.la === name));
  function site(nd: TreeNode, p: Vec, s: number, slot: number) {
    targets.push({ node: nd, p, s, slot, order: targets.length });
  }
  const style = lineage(node);
  const silhouette = style.mask;
  const warmth = near ? style.warmth : 0;
  function stamp(p: Vec, c: Vec, d: number, angle: number, id: number, a = 1, flex = 0.26, phase = 0) {
    parts[1].push(...p, ...c, d, angle, id, a, flex, phase);
    if (growing && (id < 11 || id === 12) && d > 11 && (!near || (p[1] > 138 && p[1] < 524)))
      growing.push({ p, flex });
  }
  function glow(p: Vec, d: number, alpha: number, move = 0) {
    stamp(p, [1, 0.79, 0.34], d, 0, 11, alpha, 0, move);
  }
  // Use a separate stream for the footprint layer: never consume a
  // geometry random number or change the order of leaves with collection size.
  const leafBeds = new Map<TreeNode, Leaf[]>();
  let growing: Leaf[] | null = null;
  function bed(taxon: TreeNode) {
    if (!taxon.got) {
      growing = null;
      return;
    }
    if (!leafBeds.has(taxon)) leafBeds.set(taxon, []);
    growing = leafBeds.get(taxon)!;
  }
  function illuminate() {
    let focus: Vec | null = null;
    growing = null;
    for (const [taxon, candidates] of leafBeds) {
      const owner = targets.find((site) => site.node === taxon);
      if (!owner) continue;
      const glints: Leaf[] = (owner.glints = []);
      const pick = random("dew/" + taxon.id);
      const limit = footprintCount(taxon.got, near);
      const selected: Vec[] = [];
      // Keep a stable prefix as the user collects more. Distant layers
      // compete for spacing in 3D, so the highlights survive a rotation.
      for (let j = 0; j < limit && candidates.length; j++) {
        let best = -1,
          leaf: Leaf | undefined;
        for (let i = 0; i < 32; i++) {
          const option = candidates[Math.floor(pick() * candidates.length)];
          const p = option.p;
          let score = 1e6;
          for (const s of selected)
            score = Math.min(score, Math.hypot(p[0] - s[0], p[1] - s[1], (p[2] - s[2]) * 0.55));
          if (near) {
            // Prefer a front-facing glint near the actual tip for the last push.
            if (!j) score = 240 - Math.abs(p[1] - 210) - 0.45 * Math.abs(p[0]) + 0.8 * p[2];
            else score *= 0.52 + 0.48 * clamp((p[2] + 28) / 66);
          }
          if (score > best) {
            best = score;
            leaf = option;
          }
        }
        if (!leaf || (j && best < 12)) break;
        selected.push(leaf.p);
        if (!j) focus = leaf.p;
        const { p, flex } = leaf,
          phase = pick() * TAU,
          rate = 0.67 + pick() * 0.54;
        const size = (near ? 37 : 29) * (0.79 + pick() * 0.36);
        // Keep both points of each glint tied to the same branch for picking
        // and for the delayed response to the light at its label.
        const delay = 0.24 + 0.62 * (j / limit);
        const emit = (point: Vec, d: number, offset: number) => {
          glints.push({ p: point, flex });
          parts[3].push(...point, 1, 0.75, 0.24, d, owner.order, delay, rate, flex, phase + offset);
        };
        emit(P(p[0], p[1], p[2] + 2), size, 0);
        if (j % 2 === 0) emit(P(p[0] + 6 + pick() * 4, p[1] - 4 - pick() * 6, p[2] + 1), size * 0.45, 0.48);
      }
    }
    leafBeds.clear();
    return focus;
  }
  function tube(
    curve: Curve,
    w: number,
    end: number,
    c: Vec,
    c2: Vec,
    n = 16,
    sides = 6,
    top = false,
    bottom = false,
    form: ReturnType<typeof grainShape> | null = null,
  ) {
    const buf = parts[0];
    let last = buf.length / 12,
      right: Vec | undefined;
    for (let i = 0; i <= n; i++) {
      // Tapered wood uses fractional powers of 1-t. Keep tangent samples
      // on the actual curve, including both end caps.
      const f = i / n,
        p = curve(f),
        tan = unit(sub(curve(clamp(f + 0.001)), curve(clamp(f - 0.001))));
      if (!right) right = Math.abs(tan[2]) < 0.81 ? P(0, 0, 1) : P(1, 0, 0);
      const up = unit(cross(tan, right));
      right = unit(cross(up, tan));
      const first = buf.length / 12;
      const shade = mix(c, c2, f);
      for (let j = 0; j <= sides; j++) {
        const th = (j * TAU) / sides,
          theta = th + f * 0.7;
        const norm = add(scale(right, cos(theta)), scale(up, sin(theta)));
        const rad =
          (bottom ? 1 - 0.995 * pow(1 - f, 13) : 1) *
          (top ? 1 - 0.96 * pow(f, 9) : 1) *
          (end + (w - end) * pow(1 - f, 1.23)) *
          (0.5 + 0.056 * cos(th * 3 + f * 3) + 0.029 * sin(th * 5 + f * 7));
        let u = j / sides,
          v = f,
          normal = norm,
          radius = rad,
          shadeK = 0.98 + 0.024 * sin(th * 7 + 1);
        if (form) {
          const bump = shapeAt(form, f, th);
          radius *= bump.factor;
          normal = unit(add(norm, scale(cross(tan, norm), -bump.slope)));
          normal = unit(add(normal, scale(tan, 0.21 * bump.weight * bump.dt)));
          const deflect = 0.036 * bump.weight * sin(bump.da) * bump.dt;
          u += deflect + 0.013 * sin(form.phase + f * 8) * sin(2 * th);
          v += 0.032 * bump.weight * cos(bump.da);
          shadeK *= 1 - 0.29 * bump.weight;
        }
        const point = add(p, scale(norm, radius));
        buf.push(...point, ...scale(shade, shadeK), ...normal, u, v, Math.min(w / 9, 1));
        if (i && j < sides) {
          const l = j + 1;
          indices.push(first + j, last + j, first + l, first + l, last + j, last + l);
        }
      }
      last = first;
    }
    return curve;
  }
  function bough(a: Vec, b: Vec, w: number, v: number, k: Paint, bow = P(0, 0), lum = 0.21) {
    const line = (t: number) => add(mix(a, b, t), scale(bow, sin(PI * t)));
    return tube(line, w, v, hue(k, lum - 0.09), hue(k, lum + 0.18), w >= 3 ? 18 : w >= 1 ? 8 : 4, w >= 3 ? 8 : 4);
  }

  function crown(p: Vec, k: Paint, rad: number, brightness: number, clusters = 10, lean = 0) {
    for (let i = 0; i < clusters; i++) {
      const phi = i * 2.4 + r(-0.45, 0.45);
      const d = rad * r(0.42, 1.04),
        up = r(0.29, 0.89);
      const dir = P(cos(phi) * d + lean * d, -up * d, sin(phi) * d);
      const end = add(p, dir);
      const stem = bough(p, end, rad * 0.026, 0.12, k, P(0, rad * 0.11), brightness * 0.58);
      const tint = brightness + r(-0.16, 0.14) + up * 0.17;
      for (let j = 0; j < 6; j++) {
        const q = r(0, TAU),
          l = r(0.12, 0.5) * rad;
        const e = add(stem(r(0.56, 1)), P(l * cos(q), l * r(-1, 0.41), l * sin(q)));
        const col = hue(k, tint + r(-0.17, 0.09) - (0.44 * (e[1] - end[1])) / rad);
        const extent = rad * r(0.58, 1.21),
          turn = r(-0.65, 0.65),
          map = Math.floor(r(0, 6)),
          opacity = r(0.74, 1);
        if (j < 3) stamp(e, col, extent * (near ? 1.04 : 0.92), turn, map, opacity, 0.37);
        if (j === 3 || j === 5) stamp(e, hue(k, tint + 0.12), extent * 0.82, turn, 12, 0.83, 0.28);
        if (j === 0 || j === 4) bough(stem(0.53), e, 0.66, 0.11, k, P(0, 4), 0.34);
        if (j % 2 === 0) {
          const v = r(-2.5, 0.4);
          if (j !== 2)
            stamp(
              add(e, P(3, -5, 1)),
              hue(k, tint + 0.14),
              rad * (near ? 0.68 : 0.55),
              v,
              6 + (i % 3),
              0.94,
              0.61,
            );
        }
      }
    }
  }
  function frond(
    origin: Vec,
    angle: number,
    len: number,
    k: Paint,
    z: number,
    lum: number,
    scaleLeaf = 1,
    droop = 0,
  ) {
    const dx = cos(angle) * len,
      dy = sin(angle) * len;
    const f = (t: number) => add(origin, P(dx * t, dy * t + droop * t * t, z * t));
    tube(f, Math.max(0.6, len * 0.015), 0.16, hue(k, lum - 0.19), hue(k, lum + 0.1), 9, 4);
    const count = 12;
    for (let i = 0; i < count; i++) {
      const t = 0.16 + (0.82 * i) / count,
        b = f(t),
        side = i % 2 ? 1 : -1;
      const a = Math.atan2(dy + droop * t * 2, dx) + side * (1.12 - t * 0.51 + r(-0.21, 0.21));
      const d = len * scaleLeaf * r(0.26, 0.46) * (1 - 0.47 * t) * (1 + 0.18 * (style?.leafWidth ?? 0));
      const c = hue(k, lum + r(-0.18, 0.2));
      stamp(
        add(b, P(cos(a) * d * 0.4, sin(a) * d * 0.4, 0)),
        c,
        d,
        a,
        9 + (near && Math.abs(style.leafWidth) > 0.32 ? Number(style.leafWidth < 0) : i % 2),
        0.98,
        0.7 + t * 0.4,
      );
    }
  }
  function strand(p: Vec, len: number, k: Paint, br: number) {
    const f = (t: number) => add(p, P((sin(t * 6) - t) * len * 0.041, len * t, t * len * 0.08));
    tube(f, 1.02, 0.07, hue(k, 0.21), hue(k, 0.51), 16, 4);
    for (let j = 0; j < 22; j++) {
      const q = f(r(0.01, 0.94));
      stamp(q, hue(k, r(br - 0.15, br + 0.23)), r(5, 17), r(0.75, 2.29), 9 + (j % 2), 0.95, 0.31);
      if (j % 9 === 0) glow(q, r(4, 12), 0.82);
    }
  }
  function overview() {
    const byName = Object.fromEntries(node.ch.map((c) => [c.la, c]));
    const paint = kingdoms.map((name) => lineage(byName[name]).base);
    const bark = rgb("4d5044");
    const spine = spline([P(0, 603), P(3, 566, 5), P(-7, 512, 4), P(-1, 466, -5), P(7, 416, 3), P(-6, 349, 9)]);
    tube(spine, 30, 4.5, bark, rgb("324d42"), 67, 21, false, false, grainShape("spine"));
    for (let i = 0; i < 6; i++) {
      bed(byName[kingdoms[i % 3]]);
      const a = (i * PI) / 3 + 0.56,
        k = paint[i % 3],
        h = [-17, 13, -5, 17, -13, 5][i];
      const radial = (angle: number, r: number, y: number) => P(r * cos(angle), y, r * sin(angle));
      const trunk = spline([
        radial(a - 2.62, 63, 620),
        radial(a - 2.12, 24, 589),
        add(spine(0.22), radial(a - 1.78, 11, 0)),
        add(spine(0.46), radial(a - 1.11, 8, 0)),
        add(spine(0.64), radial(a - 0.49, 12, h * 0.6)),
        radial(a - 0.21, 36, 391 + h),
        radial(a, 82, 359 + h),
        radial(a + 0.27, 103, 281 + h),
        radial(a + 0.33, 64, 203 + h),
      ]);
      tube(trunk, 16, 1.7, bark, hue(k, 0.27), 70, 14, false, false, grainShape("flute/" + i));
      // Long flutes and a flared base. A few open seams let the sky show through.
      for (let m = 0; m < 6; m++) {
        const theta = m * 0.92 + a;
        const f = (t: number) => add(trunk(t), radial(theta + t * 4.5, (1 - t) * 7.8, 1.23 * cos(theta)));
        tube(f, r(1.1, 3.3), 0.15, hue(5, r(0.04, 0.33)), hue(k, 0.42), 40, 5);
      }
      for (let j = 0; j < 15; j++) {
        const t = j / 14,
          phi = a + r(-0.61, 0.62);
        const endRad = j === 14 ? r(9, 46) : j < 7 ? r(85, 128) : r(55, 113);
        const end = radial(phi, endRad, 376 - 160 * t + h + r(-13, 13));
        const b = trunk(0.576 + 0.36 * t);
        const branch = spline([
          b,
          add(mix(b, end, 0.38), radial(phi, 4, 19)),
          add(mix(b, end, 0.74), radial(phi, 10, 14)),
          end,
        ]);
        tube(
          branch,
          5.6 - t * 3,
          0.44,
          hue(k, 0.08),
          hue(k, 0.36),
          17,
          7,
          false,
          true,
          grainShape("twig/" + i + "/" + j),
        );
        for (let d = 0; d < 3; d++) {
          const start = branch(0.5 + d * 0.2),
            angle = r(0, TAU);
          const twig = add(start, radial(angle, r(14, 39), r(-41, 0)));
          bough(start, twig, 1.5, 0.16, k, P(0, 6));
          crown(twig, k, r(27, 42), 0.19 + 0.24 * t, 6, cos(phi) * 0.25);
        }
        if (j < 6 && j % 2 === 1) {
          frond(branch(0.74), 1.5 + r(-0.91, 0.91), r(22, 44), k, 6, 0.46);
          if (j === 3) strand(branch(0.89), r(28, 61), k, 0.49);
        }
      }
      if (i < 3) {
        const name = kingdoms[i];
        site(byName[name], trunk(0.84), 0.238, i);
      }
      for (let j = 0; j < 3; j++) {
        const phi = a + j * 0.346;
        bed(byName[kingdoms[5 + ((i + j) % 3)]]);
        const rootHue = paint[5 + ((i + j) % 3)];
        const tip = radial(phi, r(112, 185), r(672, 738));
        const root = spline([
          spine(0.23),
          radial(phi - 0.26, 24, 583),
          radial(phi, 49, 603),
          radial(phi + 0.21, 99, 628),
          tip,
        ]);
        tube(root, 8, 0.42, bark, hue(6, 0.52), 32, 8);
        for (let m = 0; m < 11; m++) {
          const start = root(r(0.31, 0.99));
          const end = add(start, radial(phi + r(-1.3, 1.3), r(20, 50), r(26, 69)));
          const q = bough(start, end, 1.68, 0.12, 5, P(r(-12, 12), -6, r(-12, 12)), 0.32);
          for (let h = 0; h < 7; h++) {
            const u = q(r(0.25, 1)),
              v = add(u, P(r(-17, 17), r(7, 28), r(-13, 13)));
            bough(u, v, 0.59, 0.11, 6, P(0, -4), 0.47);
            stamp(v, hue(rootHue, r(0.11, 0.43)), r(14, 33), r(-3, 3), 12, 0.35, 0.02);
          }
        }
      }
    }
    for (let i = 0; i < 2; i++) {
      bed(byName[kingdoms[3 + i]]);
      const angle = i * PI - 0.53,
        k = paint[3 + i];
      const end = P(78 * cos(angle), 494 + 21 * i, 78 * sin(angle));
      const path = bough(spine(0.28), end, 5, 0.67, k, P(0, 16, 4));
      for (let j = 0; j < 12; j++) {
        const a = r(0, TAU),
          len = r(6, 31);
        const v = add(end, P(cos(a) * len, r(-18, 10), sin(a) * len));
        bough(path(r(0.31, 0.82)), v, 1.61, 0.2, k, P(0, 6, 1));
        crown(v, k, r(19, 34), 0.42, 5);
      }
      site(byName[kingdoms[3 + i]], end, 0.11, 3 + i);
    }
    growing = null;
    for (let i = 0; i < 1300; i++) {
      const a = r(0, TAU),
        len = r(12, 220);
      stamp(
        P(len * cos(a), 606 + r(-3, 3), len * sin(a)),
        hue(6, r(0.42, 0.86)),
        r(3, 18),
        0,
        12,
        r(0.16, 0.33) * clamp((225 - len) / 120),
        0,
      );
    }
    for (const [x, y, z, k] of [
      [93, 671, 49, 5],
      [-81, 685, 20, 6],
      [2, 721, -98, 7],
    ]) {
      site(byName[kingdoms[k]], P(x, y, z), 0.15, k);
    }
    illuminate();
  }

  // Every direct taxon is a lateral bough on this junction. Its distal
  // section is the exact same mesh as the trunk in that taxon's local frame.
  const total = node.ch.length;
  const circuit = total > 6;
  const tint = style?.base;
  const accents = near ? [tint, style.shadow, tint, style.highlight] : [];
  const wood = warmth > 0.22 ? 6 : 5;
  function packageMesh() {
    const mesh = render.bake(parts, indices, true, warmth);
    parts = [[], [], [], []];
    indices = [];
    return mesh;
  }
  function boughFrame(taxon: TreeNode) {
    const rnd = random("wood:" + taxon.id);
    const bend = (rnd() - 0.5) * 90,
      twist = (rnd() - 0.5) * 43;
    return spline([
      P(bend, 1050, 26),
      P(bend * 0.91, 918, 19),
      P(twist - 16, 794, 0),
      P(twist + 13, 696, 7),
      P(5, 625, -4),
      P(0, 575, 0),
    ]);
  }
  function timber(taxon: TreeNode, origin: Vec, zoom: number, detail: boolean) {
    const path = boughFrame(taxon);
    const f = (t: number) => add(origin, scale(path(t), zoom));
    const dark = rgb("3e352b"),
      pale = rgb("65533c");
    tube(f, 251 * zoom, 108 * zoom, dark, pale, 56, 26, true, true, grainShape(taxon.id));
    const rand = random("fluting:" + taxon.id);
    for (let j = 0; j < 9; j++) {
      const angle = (TAU * j) / 9 + rand() * 0.39;
      const grain = (t: number) => {
        const tan = unit(sub(f(t + 0.001), f(t - 0.001)));
        const th = angle + 0.72 * t + 0.14 * sin(7 * t + angle) + 0.058 * sin(15 * t - angle);
        const radius =
          (1 - 0.995 * pow(1 - t, 13)) *
          (1 - 0.96 * pow(t, 7)) *
          (108 + 143 * pow(1 - t, 1.23)) *
          (0.455 + 0.055 * cos(angle * 3 - 2.5 * t));
        return add(f(t), scale(P(-tan[1] * cos(th), tan[0] * cos(th), sin(th)), radius * zoom));
      };
      tube(
        grain,
        zoom * (10 + rand() * 16),
        zoom * 2.1,
        hue(6, rand() * 0.13),
        hue(6, 0.23),
        detail ? 34 : 24,
        7,
        true,
        true,
      );
    }
    return f;
  }
  // Several planes of giant wood are visible beyond the fork. They are less
  // saturated and less contrasty than the branches that can be entered.
  function forest() {
    for (let i = 0; i < 12; i++) {
      const z = (-1090 + i * 55) * (1 + 0.24 * style.distance);
      const side = i % 2 ? 1 : -1;
      const x = side * r(105, 495);
      const path = spline([
        P(x, 1750, z),
        P(x + side * 50, 822, z),
        P(x * 0.76, 528, z - 50),
        P(x * 0.89 + side * 117, 255, z - 71),
        P(-x * 0.33, -470, z - 18),
      ]);
      tube(path, r(91, 176), 8, hue(wood, 0.07), hue(tint, 0.12), 32, 8);
      for (let j = 0; j < 6; j++) {
        const p = path(r(0.32, 0.88)),
          e = add(p, P(r(-230, 230), r(-281, -68), r(-60, 50)));
        const b = bough(p, e, r(6, 29), 1, wood, P(0, 41, 5));
        for (let l = 0; l < 17; l++) {
          const center = add(b(r(0.57, 1)), P(r(-69, 69), r(-94, 8), r(-55, 62)));
          stamp(center, hue(accents[i % accents.length], r(0.1, 0.5)), r(103, 225), r(-1, 1), l % 6, 0.86, 0.18);
        }
      }
    }
    // Cropped lateral sprays, framing the clear shaft of sky.
    for (const side of [-1, 1]) {
      for (let i = 0; i < 10; i++) {
        const y = -74 + i * 98;
        const p = P(side * r(243, 385), y, r(-325, -156));
        const path = bough(P(side * 467, y + 240, -310), p, r(18, 48), 2, wood, P(side * 31, 48, 0));
        for (let j = 0; j < 8; j++) {
          const u = add(path(r(0.66, 1)), P(r(-58, 58), r(-105, 20), r(-16, 71)));
          stamp(u, hue(accents[i % accents.length], r(0.15, 0.59)), r(113, 208), r(-1, 1), j % 6, 0.96, 0.37);
        }
        if (i % 2 === 0) strand(path(0.96), r(122, 243), tint, 0.4);
      }
    }
    for (let j = 0; j < 460; j++) {
      const p = P(r(-310, 310), r(-22, 915), r(-215, 218));
      glow(p, r(3, 15), r(0.25, 0.98), r(0.1, 11));
    }
    // No animal or habitat inference. Luminous pollen is deliberately
    // abstract and may be used in any taxon.
    for (let j = 0; j < 50; j++) {
      const p = P(r(-225, 225), r(72, 438), r(-138, 86));
      glow(p, r(5, 17), r(0.45, 0.88), r(0.4, 9.8));
    }
  }
  function trunk() {
    const path = timber(node, P(0, 0), 1, true);
    // The initial side and the reverse share a continuous ring of small
    // plants. Keep their randomness separate from the v5 silhouette.
    const saved = rng;
    rng = random("back:" + node.id);
    for (let i = 0; i < 143; i++) {
      const u = r(0.29, 0.965),
        phi = r(PI * 0.87, PI * 2.13);
      const rad = (108 + 143 * pow(1 - u, 1.23)) * 0.54;
      const p = add(path(u), P(rad * cos(phi), r(-6, 6), rad * sin(phi)));
      const k = accents[i % accents.length];
      stamp(p, hue(k, r(0.18, 0.43)), r(14, 47), phi, i % 6, 0.95, 0.36);
      if (i % 8 === 0) frond(p, r(-2.89, -0.22), r(22, 52), k, -15, 0.39, 0.74);
      if (i % 5 === 0) glow(p, r(4, 12), 0.75);
    }
    for (let i = 0; i < 14; i++) {
      const a = ((i + 0.45) * TAU) / 14;
      const radial = (t: number) => {
        const angle = a + 0.51 * sin(3.1 * t + a * 0.4),
          radius = 69 + t * 32;
        return add(path(0.89 - 0.64 * t), P(radius * cos(angle), 7 * sin(6 * t), radius * sin(angle)));
      };
      tube(radial, r(2, 5), 0.2, hue(wood, 0.13), hue(wood, 0.49), 24, 4, true, true);
      for (let j = 0; j < 13; j++) {
        const p = radial(r(0.03, 0.97));
        stamp(p, hue(tint, r(0.23, 0.68)), r(6, 16), r(0.17, 2.84), j % 2 ? 9 : 10, 0.94, 0.32);
      }
    }
    rng = saved;
    // Round knots and the ridge of moss over the lip of the trunk.
    for (let i = 0; i < 13; i++) {
      const t = (TAU * i) / 13;
      const a = path(0.45 + r(-0.12, 0.12));
      const q = P(31 * cos(t), r(588, 623), 28 * sin(t));
      const cord = spline([
        add(a, P(66 * cos(t), 12, 66 * sin(t))),
        add(path(0.69), P(58 * cos(t + 0.26), 0, 59 * sin(t + 0.26))),
        q,
        add(q, P(-2, -24, -7)),
      ]);
      tube(cord, 24, 3, hue(wood, 0.09), hue(wood, 0.26), 21, 8, true, true);
    }
    for (let j = 0; j < 112; j++) {
      const s = j % 2 === 0 ? 1 : -1,
        t = r(0.31, 0.94);
      const radius = (108 + 143 * pow(1 - t, 1.23)) * 0.5;
      const o = add(path(t), P(s * radius * r(0.54, 1.06), r(-9, 10), radius * r(0.56, 1.12)));
      const k = accents[j % accents.length];
      stamp(o, hue(k, r(0.15, 0.49)), r(14, 49), r(-2, 2), j % 6, 0.93, 0.41);
      if (j % 4 === 0) frond(o, s === 1 ? r(-1.6, -0.27) : r(-2.89, -1.5), r(25, 73), k, 13, r(0.24, 0.61), 0.82);
      if (j % 3 === 1) {
        for (let l = 0; l < 4; l++) glow(add(o, P(r(-9, 9), r(-13, 4), r(1, 7))), r(4, 13), r(0.63, 1));
      }
    }
    // Hide the change in bark tessellation behind a living collar.
    for (let i = 0; i < 48; i++) {
      const u = r(-1, 1),
        y = 608 + 32 * sin(u * 3) + r(-29, 25);
      const p = P(u * 61, y, 70 + r(0, 13));
      const k = accents[i % accents.length];
      stamp(p, hue(k, r(0.11, 0.49)), r(24, 57), r(-1, 1), i % 6, 0.99, 0.54);
      if (i % 5 === 0) frond(p, r(-3, -0.21), r(29, 66), k, 21, 0.54);
      if (i % 3 === 0) glow(add(p, P(0, -6, 12)), 12, 0.82);
    }
    for (let i = 0; i < 10; i++) {
      const th = r(0.4, 2.6);
      const q = P(38 * cos(th), r(612, 651), 49 * sin(th));
      const c = spline([
        add(q, P(1, 11, -32)),
        q,
        P(72 * cos(th + 0.28), 697, 86),
        P(95 * cos(th + 0.63), 811, 119),
        P(147 * cos(th + 0.78), 941, 152),
      ]);
      tube(c, r(1.5, 4.1), 0.21, hue(6, 0.31), hue(wood, 0.18), 37, 5, false, true);
      for (let j = 0; j < 18; j++) {
        const point = c(r(0.32, 0.86));
        if (j % 3 === 0) glow(point, 8, 0.89);
        stamp(point, hue(tint, r(0.32, 0.62)), r(5, 16), r(-2, 1), 10, 0.88, 0.41);
      }
    }
  }
  function fringe() {
    for (let i = 0; i < 10; i++) {
      const s = i % 2 ? 1 : -1,
        z = r(118, 280),
        top = i < 4;
      const p = P(s * 304, top ? -84 : 951, z);
      const end = P(s * r(86, 155), top ? r(85, 175) : r(619, 747), z + 16);
      const cord = bough(p, end, r(6, 17), 0.36, wood, P(s * 17, 18, 7));
      for (let j = 0; j < 8; j++) {
        const q = cord(r(0.39, 1));
        const h = top ? 1 : -1;
        frond(
          q,
          (s > 0 ? PI : 0) - s * h * r(0.07, 1.55),
          r(41, 105),
          accents[i % accents.length],
          r(-11, 16),
          r(0.14, 0.41),
          r(0.78, 1.2),
          h * 18,
        );
      }
    }
  }
  function branch(site: Site) {
    const { node: child, s } = site,
      origin = site.origin!,
      k = site.k!;
    const upper = timber(child, origin, s, false);
    const lo = upper(0),
      thick = 251 * s;
    const lean = site.lean!;
    const start = P(r(-6, 6), r(650, 681), r(-23, -6));
    const delta = total === 1 ? 29 : r(10, 24);
    const side = lean >= 0 ? 1 : -1;
    const stem = spline([
      start,
      add(mix(start, lo, 0.24), P(lean * 0.34, 7, -8)),
      add(mix(start, lo, 0.49), P(lean * 0.82 + side * delta, -9, 3)),
      add(mix(start, lo, 0.7), P(lean * 0.44 - side * delta * 0.23, 6, -7)),
      add(mix(start, lo, 0.89), P(-side * delta * 0.59, 3, 2)),
      lo,
      upper(0.44),
    ]);
    site.at = stem;
    const girth = total === 1 ? 111 : total <= 3 ? 81 : r(49, 73);
    tube(
      stem,
      girth,
      thick * 0.79,
      rgb("45362c"),
      rgb("4b4136"),
      60,
      19,
      false,
      true,
      grainShape("arm/" + child.id),
    );
    for (let j = 0; j < 7; j++) {
      const a = j * 2.4;
      const cord = (t: number) => {
        const th = a + 0.99 * t + 0.14 * sin(t * 9 + a),
          radius =
            (1 - 0.995 * pow(1 - t, 13)) * 0.48 * (thick * 0.81 + (girth - thick * 0.81) * pow(1 - t, 1.23));
        return add(stem(t), P(radius * cos(th), 0, radius * sin(th)));
      };
      tube(cord, r(3, 7), 0.52, hue(wood, r(0.06, 0.23)), hue(6, 0.24), 29, 6, true, true);
    }
    for (let j = 0; j < 39; j++) {
      const t = r(0.13, 0.91),
        sign = j % 2 === 0 ? 1 : -1;
      const rad = 0.5 * girth * (1 - t) + 0.34 * thick * t;
      const o = add(stem(t), P(sign * rad * 0.89, 0, rad * 0.89));
      stamp(o, hue(k, r(0.26, 0.5)), r(13, 31), r(-1, 1), j % 6, 0.88, 0.31);
      if (j % 5 === 1) frond(o, sign > 0 ? r(-1.46, -0.34) : r(-2.8, -1.62), r(18, 47), k, 5, r(0.26, 0.53), 0.84);
      if (j % 4 === 0) glow(o, 9, 0.87);
    }
    // Crooked sprays off the tip keep recognizable bearings during a dive.
    for (let j = 0; j < 6; j++) {
      const p = upper(r(0.53, 0.91)),
        side = j % 2 ? 1 : -1;
      const v = add(p, P(side * r(19, 96), r(-174, -30), r(-68, 43)));
      const b = bough(p, v, r(3, 7), 0.52, wood, P(side * 14, 15, 1));
      for (let l = 0; l < 2; l++) {
        const q = add(b(r(0.6, 0.97)), P(r(-27, 27), r(-42, 5), r(-40, 40)));
        bough(b(0.52), q, 1.9, 0.26, k, P(0, 7));
        crown(q, l === 0 ? site.alt! : k, r(31, 63), r(0.28, 0.55), 4);
      }
      if (j % 3 === 0) strand(b(0.71), r(55, 139), k, 0.42);
    }
    for (let j = 0; j < (total === 1 ? 15 : 9); j++) {
      const sign = j % 2 ? 1 : -1,
        base = stem(r(0.29, 0.91));
      const size = total === 1 ? 1.64 : 1.24;
      const q = add(base, P(sign * r(48, 92) * size, -r(42, 108), r(-57, 15)));
      const b = bough(base, q, r(3, 8) * size, 0.46, wood, P(sign * 19, 19));
      frond(b(0.79), -1.43 + sign * 0.98, r(26, 56), k, 6, 0.43);
      if (j % 3 === 0) strand(b(0.88), r(33, 106), k, 0.42);
      const rad = r(26, 41) * size;
      for (let h = 0; h < 14; h++) {
        const p = add(q, P(r(-rad, rad) * 0.76, r(-rad, rad * 0.29), r(-21, 21)));
        stamp(
          p,
          hue(j % 3 === 0 ? k : site.alt!, r(0.19, 0.65)),
          r(0.71, 1.48) * rad,
          r(-0.7, 0.7),
          h % 6,
          0.96,
          0.66,
        );
      }
    }
    // Crevices support small ferns and soft clusters, leaving the
    // handoff section legible when it is enlarged.
    for (let i = 0; i < 14; i++) {
      const t = r(0.04, 0.89),
        side = i % 2 ? 1 : -1;
      const b = upper(t);
      const p = add(b, P(side * s * r(57, 112), r(-9, 4), s * r(66, 103)));
      stamp(p, hue(k, r(0.28, 0.72)), r(14, 30), r(-1, 1), i % 6, 0.94, 0.31);
      if (i % 3 === 0) frond(p, r(-2.98, -0.26), r(14, 29), k, 4, 0.47);
    }
  }
  const maps = new Map<Site, Mesh>();
  if (!near) {
    overview();
    for (let i = 0; i < 168; i++) glow(P(r(-266, 266), r(61, 776), r(-83, 265)), r(2, 7), r(0.45, 1), r(0.1, 11));
    for (let j = 0; j < 12; j++) {
      const spread = r();
      const p = P((r() + r() - 1) * 60, (r() + r() - 1) * 34, (r() + r() - 1) * 39);
      parts[2].push(
        ...p,
        ...rgb(j % 5 === 4 ? "925831" : "283d40"),
        r(5, 13),
        spread * 2.7 + 3.2,
        0,
        r(0.68, 0.94),
        0,
        r(0.04, 0.92),
      );
    }
    // The overview owns its pass. Focus objects must never reach mesh
    // parameters (sweep offset and depth clearing).
    const overviewMesh = render.bake(parts, indices, false, warmth);
    return {
      node,
      targets,
      warmth,
      free: overviewMesh.free,
      draw(cam: number[], yaw: number, pitch: number) {
        overviewMesh.draw(cam, yaw, pitch);
      },
    };
  }
  forest();
  const background = packageMesh();
  trunk();
  const mainStem = packageMesh();
  fringe();
  const foreground = packageMesh();
  targets.push(...planBranches(node));
  function ensure(site: Site) {
    let value = maps.get(site);
    if (!value) {
      rng = random("fork:" + site.node.id);
      bed(site.node);
      branch(site);
      site.droplet = illuminate();
      value = packageMesh();
      maps.set(site, value);
    }
    return value;
  }
  // A panorama around the junction. Unwrap across the seam so branch zero
  // follows the last one continuously. Rendering and hit-testing share it.
  function displacement(site: Site, heading: number) {
    const x = heading - site.order;
    if (circuit) return x - total * Math.round(x / total);
    return ((total - 1) * 0.5 - site.order) * Math.min(1.24, 5.7 / total) + heading;
  }
  function visible(heading: number) {
    return targets
      .map((site) => ({ site, q: displacement(site, heading) }))
      .filter((v) => Math.abs(v.q) < 4.9)
      .sort((a, b) => Math.abs(b.q) - Math.abs(a.q));
  }
  function point(site: Site, q: number, t = site.atLabel!) {
    ensure(site);
    return projectPoint(site.at!(t), q);
  }
  function projectPoint(p: Vec, q: number) {
    const f = clamp((644 - p[1]) / 447),
      spread = f * f * (3 - 2 * f);
    const a = 0.238 * q,
      d = 5 + 531 * spread + 46 * sin(f * 3.14);
    return [p[0] + sin(a) * d, p[1] + (1 - cos(a)) * spread * 346, p[2] - (1 - cos(a)) * spread * 208];
  }

  // Pan in units of taxon spacing. All periodic layers return to their
  // original bearing after one complete revolution, even after a reversal.
  function bearing(heading: number, pitch: number) {
    const turns = circuit ? heading / total : heading * 0.128;
    const spin = TAU * turns;
    const phase = turns * (circuit ? Math.max(1, Math.round(total / 44)) : 1);
    return {
      spin,
      sun: 0.115 * sin(spin) + 0.32 * style.exposure,
      wind: [phase, pitch, silhouette, style.breeze],
    };
  }
  return {
    node,
    targets,
    warmth,
    circuit,
    visible,
    point,
    projectPoint,
    displacement,
    bearing,
    draw(
      cam: number[],
      heading: number,
      pitch: number,
      alpha = 1,
      reveal = 1,
      joining: Site | null = null,
      progress = 0,
    ) {
      if (alpha < 0.002) return;
      const { spin } = bearing(heading, pitch);
      const drift = sin(spin) * 0.127;
      background.draw(cam, -drift, pitch, alpha, reveal);
      // The collar turns about the same world axis as its bark and vines.
      mainStem.draw(cam, spin, pitch, alpha, reveal);
      const front = visible(heading);
      for (const { site, q } of front) {
        const k = clamp((4.46 - Math.abs(q)) / 1.19) * (Math.abs(q) > 1.6 ? clamp((4.1 - cam[3]) / 1.25) : 1);
        if (cam[3] > 4.1 && Math.abs(q) > 1.6) continue;
        if (!k) continue;
        const a = (site === joining ? Math.max(alpha, 1 - progress * progress * progress) : alpha) * k;
        ensure(site).draw(cam, 0, pitch, a, reveal, q);
      }
      foreground.draw(cam, 0.27 * sin(spin * 2) + 0.064 * sin(spin), pitch, alpha, reveal);
      if (maps.size > 18) {
        for (const [site, m] of maps)
          if (Math.abs(displacement(site, heading)) > 7) {
            m.free();
            maps.delete(site);
            site.glints = undefined;
          }
      }
    },
    free() {
      for (const m of [background, mainStem, foreground, ...maps.values()]) m.free();
    },
  };
}
