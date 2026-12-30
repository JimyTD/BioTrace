import { t } from "@biotrace/messages";
import type { Scene, Site } from "./scene";
import { lineage } from "./lineage";
import { labelOf } from "../treeModel";

const ns = "http://www.w3.org/2000/svg";
type Hit = {
  site: Site;
  el: HTMLButtonElement;
  g: SVGGElement;
  w: number;
  h: number;
  q: number;
  shown: boolean;
  anchor: number[];
};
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
    calling = undefined;
    previous = -1;
    lastCall = -Infinity;
    nextCall = 0;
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
      if (n.got) g.classList.add("has-glints");
      g.style.setProperty("--leaf", lineage(n).swatch);
      lines.append(g);
      names.append(el);
      return { site, el, g, w: 80, h: 36, q: 0, shown: false, anchor: [0, 0] };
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
    l.anchor[0] = a;
    l.anchor[1] = b;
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
        // The short-screen card already reserves space beneath the stage.
        // Leave enough of the leader exposed for its endpoint to be tappable.
        const compact = pinned && height < 600;
        place(l, x, Math.min(height - (compact ? 42 : 62), Math.max(compact ? 86 : 104, y)), a, b, pinned);
      }
      return;
    }
    const visible = scene.visible(pan).reverse();
    if (pinned) visible.sort((a, b) => Number(b.site === pinned) - Number(a.site === pinned));
    for (const { site, q } of visible) {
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
  // One visible branch at a time. The shader receives the same clock,
  // with a small additional delay per leaf. No timers survive a scene change.
  let calling: Hit | undefined,
    lastCall = -Infinity,
    nextCall = 0,
    previous = -1;
  function signal(time: number, pinned: Site | null, reduced: boolean) {
    if (calling && (!calling.shown || pinned || time - lastCall > 2.8)) {
      calling.g.style.removeProperty("--pulse");
      calling = undefined;
    }
    if (pinned?.node.got) return { owner: pinned.order, age: 0, pinned: true };
    if (reduced || pinned) return;
    if (time >= nextCall) {
      const choices = hits.filter((h) => h.shown && h.site.node.got);
      if (choices.length) {
        calling = choices.find((h) => h.site.order > previous) ?? choices[0];
        previous = calling.site.order;
        lastCall = time;
      }
      nextCall = time + (choices.length ? 4.6 : 1);
    }
    if (!calling) return;
    const age = time - lastCall;
    calling.g.style.setProperty("--pulse", (smooth(age / 0.64) * (1 - smooth((age - 0.64) / 1.21))).toFixed(2));
    return { owner: calling.site.order, age, pinned: false };
  }
  function pickAnchor(x: number, y: number) {
    let hit: Site | undefined,
      best = 17;
    for (const l of hits) {
      if (!l.shown) continue;
      const d = Math.hypot(x - l.anchor[0], y - l.anchor[1]);
      if (d < best) {
        best = d;
        hit = l.site;
      }
    }
    return hit;
  }
  function pickLight(scene: Scene, x: number, y: number, time: number) {
    let hit: Site | undefined,
      best = 15;
    const breeze = scene.bearing?.(angle, pitch).wind[3] ?? 0;
    const visible = scene.visible?.(angle) ?? scene.targets.map((site) => ({ site, q: 0 }));
    for (const { site, q } of visible) {
      if (!site.glints || Math.abs(q) > 4.1) continue;
      for (const { p, flex } of site.glints) {
        // Mirror the vertex shader's wind and the same perspective as the label.
        const sway =
          flex *
          Math.sin(time * (0.61 + 0.15 * breeze) + p[2] * 0.007 + p[1] * 0.015) *
          Math.sin(time * 0.34 + p[0] * 0.013) *
          (0.93 + 0.46 * breeze);
        const pos = [p[0] + sway * 2.2, p[1] + sway * 0.8, p[2]];
        const point = scene.projectPoint?.(pos, q) ?? pos;
        const [a, b] = project(point, !scene.projectPoint);
        const d = Math.hypot(x - a, y - b);
        if (d < best) {
          best = d;
          hit = site;
        }
      }
    }
    return hit;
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
  return { measure, layout, pick, pickAnchor, pickLight, signal, bind };
}
