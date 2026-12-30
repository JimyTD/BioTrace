import { t } from "@biotrace/messages";
import type { Scene, Site } from "./scene";
import { lineage } from "./lineage";
import { labelOf } from "../treeModel";

const ns = "http://www.w3.org/2000/svg";
type Hit = { site: Site; el: HTMLButtonElement; g: SVGGElement; w: number; h: number; q: number; shown: boolean };
export function smooth(t: number) {
  t = Math.min(1, Math.max(0, t));
  return t * t * (3 - 2 * t);
}

// Only the current tier needs controls. Reuse their DOM while panning, and
// keep the projection in step with the shader's uniform portrait fit.
export function labels(host: HTMLElement, enter: (site: Site) => void) {
  const lines = document.createElementNS(ns, "svg");
  lines.setAttribute("aria-hidden", "true");
  const names = document.createElement("div");
  names.className = "bt-tree-names";
  host.append(lines, names);
  let hits: Hit[] = [],
    width = 390,
    height = 844,
    scale = 1,
    angle = 0,
    pitch = 0;
  const boxes: { x: number; y: number; w: number; h: number }[] = [];
  function measure() {
    width = host.clientWidth || 390;
    height = host.clientHeight || 844;
    scale = Math.min(width / 390, height / 844);
    for (const l of hits) {
      l.w = l.el.offsetWidth || l.w;
      l.h = l.el.offsetHeight || l.h;
    }
  }
  function bind(scene: Scene) {
    names.replaceChildren();
    lines.replaceChildren();
    hits = scene.targets.map((site) => {
      const n = site.node;
      const el = document.createElement("button");
      el.type = "button";
      el.textContent = labelOf(n);
      el.onclick = () => enter(site);
      el.className = "bt-tree-name";
      if (n.got) {
        const b = document.createElement("sup");
        b.textContent = String(n.got);
        b.title = t("tree3d.statGot", { count: n.got });
        el.append(b);
      }
      const g = document.createElementNS(ns, "g");
      for (const type of ["path", "path", "circle", "circle"]) g.append(document.createElementNS(ns, type));
      g.style.setProperty("--leaf", lineage(n).swatch);
      lines.append(g);
      names.append(el);
      return { site, el, g, w: 80, h: 36, q: 0, shown: false };
    });
    measure();
  }
  function project(p: number[], root: boolean) {
    const a = root ? angle : 0,
      x = p[0] * Math.cos(a) + p[2] * Math.sin(a),
      z = p[2] * Math.cos(a) - p[0] * Math.sin(a);
    const k = scale / Math.max(0.16, 1 - z / (root ? 1960 : 790));
    return [width / 2 + x * k, height / 2 + (p[1] - 422 + pitch * z) * k];
  }
  function place(l: Hit, x: number, y: number, a: number, b: number, pin?: Site | null) {
    l.el.style.transform = "translate(" + x + "px," + y + "px) translate(-50%,-50%)";
    l.el.classList.toggle("is-pinned", l.site === pin);
    l.g.classList.toggle("is-pinned", l.site === pin);
    for (const item of l.g.children) {
      if (item.tagName === "path") item.setAttribute("d", "M" + x + " " + y + " L" + a + " " + b);
      else {
        item.setAttribute("cx", String(a));
        item.setAttribute("cy", String(b));
      }
    }
    l.shown = true;
    boxes.push({ x, y, w: l.w, h: l.h });
  }
  function layout(scene: Scene, pan: number, tilt: number, pinned: Site | null) {
    angle = pan;
    pitch = tilt;
    boxes.length = 0;
    for (const l of hits) l.shown = false;
    const bound = (a: number, w: number) => Math.max(w / 2 + 6, Math.min(width - w / 2 - 6, a));
    if (!scene.visible) {
      for (const l of hits) {
        const { site, w, h } = l,
          k = site.slot!;
        const [a, b] = project([site.p[0], site.p[1] - (k >= 5 ? 0 : site.s * 310), site.p[2]], true);
        const x = bound(width / 2 + (a - width / 2) * 1.49, w);
        let y = height / 2 + ([177, 266, 349, 448, 522, 644, 697, 754][k] - 422) * scale;
        const side = [-1, 1, 1, -1, 1, -1, 1, 1][k];
        y += side * Math.max(0, 30 - (y - b) * side) * (1 - smooth((Math.abs(x - a) - w * 0.42) / 18));
        for (const box of boxes) {
          const nudge = 1 - smooth((Math.abs(box.x - x) - (w + box.w) / 2 - 6) / 16);
          if (Math.abs(box.y - y) < h + 2) y += (y > box.y ? 1 : -1) * (h + 2 - Math.abs(box.y - y)) * nudge;
        }
        place(l, x, Math.min(height - 62, Math.max(104, y)), a, b);
      }
      return;
    }
    for (const { site, q } of scene.visible(pan).reverse()) {
      const l = hits[site.order];
      l.q = q;
      if (Math.abs(q) > 3.38 || boxes.length === 6) continue;
      for (const delta of [0, 0.13, -0.115, 0.21, -0.19, 0.27]) {
        const [a, b] = project(scene.point!(site, q, site.atLabel! + delta - 0.092 * Math.abs(q)), false);
        if (a < 10 || a > width - 10 || b < 115 || b > height - 60) continue;
        const x = bound(a, l.w),
          y = b - 12 - l.h / 2;
        if (
          y - l.h / 2 < 78 ||
          boxes.some((o) => Math.abs(y - o.y) < (l.h + o.h) / 2 + 2 && Math.abs(x - o.x) < (l.w + o.w) / 2 + 7)
        )
          continue;
        place(l, x, y, a, b, pinned);
        break;
      }
    }
    for (const l of hits) {
      if (l.el.hidden === l.shown) {
        l.el.hidden = !l.shown;
        l.g.style.display = l.shown ? "" : "none";
      }
    }
  }
  function pick(scene: Scene, x: number, y: number) {
    let hit: Site | undefined,
      dist = scene.point ? 25 : 42;
    for (const l of hits) {
      if (!l.shown) continue;
      const { site } = l;
      const samples = scene.point
        ? Array.from({ length: 17 }, (_, i) => scene.point!(site, l.q, 0.2 + 0.045 * i))
        : [[site.p[0], site.p[1] - (site.slot! >= 5 ? 0 : site.s * 310), site.p[2]]];
      for (const p of samples) {
        const [a, b] = project(p, !scene.point),
          len = Math.hypot(x - a, y - b);
        if (len < dist) {
          dist = len;
          hit = site;
        }
      }
    }
    return hit;
  }
  return { measure, layout, pick, bind };
}
