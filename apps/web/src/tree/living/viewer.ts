import { type TreeNode, type SpeciesTree, type TreeCollectible } from "../treeModel";
import { renderer } from "./renderer";
import { base, makeScene, type Scene, type Site } from "./scene";
import { labels, smooth } from "./labels";
import type { Route, TreeSession } from "./model";

type View = Scene & { angle: number; pitch: number };
export type Events = {
  focus: (node: TreeNode) => void;
  preview: (node: TreeNode | null) => void;
  arrival: (node: TreeNode, item?: TreeCollectible) => void;
  quiet: (value: boolean) => void;
  subtitle: (node: TreeNode | null) => void;
  leave: () => void;
  failure: () => void;
};
type Movement = (time: number) => void;
type Touch = { x: number; y: number; pan: number; tilt: number; pointer: number };
type Tour = Route & { at: number | null; pan: number; tilt: number; step: number };
type Arrival = { node: TreeNode; target: number[]; delta: number; progress: number };
export type TreeViewer = ReturnType<typeof createViewer>;

export function createViewer(
  host: HTMLDivElement,
  tree: SpeciesTree,
  initial: string | null,
  reduce: boolean,
  events: Events,
  session: TreeSession,
  initialEntry?: Pick<TreeCollectible, "track" | "id">,
  selection?: TreeNode | null,
) {
  const { root, byId } = tree;
  const pickFootprint = session.pick;
  const canvas = document.createElement("canvas");
  host.replaceChildren(canvas);
  const gl = renderer(canvas);
  const marks = labels(host, (site) => guard(() => enter(site)));
  const controller = new AbortController(),
    { signal } = controller;
  const views = session.painting;
  let scene: View,
    pending: View | null = null,
    flight: Movement | null = null;
  let pan = 0,
    tilt = 0,
    seconds = 0,
    offset = 0,
    resumeAt = 0;
  let quiet = false,
    paused = false,
    destroyed = false,
    failed = false;
  let tour: Tour | null = null,
    drag: Touch | null = null,
    arrival: Arrival | null = null,
    pinned: Site | null = null,
    preview: TreeNode | null = null;
  let dirty = false,
    raf = 0,
    last = performance.now(),
    slow = 0,
    dpr = Math.min(2, window.devicePixelRatio || 1);
  function fail() {
    if (destroyed || failed) return;
    failed = true;
    events.failure();
  }
  function guard(fn: () => void) {
    if (destroyed || failed) return;
    try {
      fn();
    } catch (error) {
      console.error(error);
      fail();
    }
  }
  function lightFor(view: View, heading: number, pitch: number) {
    const state = view.bearing?.(heading, pitch) ?? { wind: [0, 0, 0, 0], sun: heading };
    return { ...state, inner: view.node === root ? 0 : 1, warmth: view.warmth };
  }
  function draw() {
    const light = lightFor(scene, pan, tilt);
    if (!quiet) marks.layout(scene, pan, tilt, pinned);
    const signal = quiet ? undefined : marks.signal(seconds, pinned, reduce);
    gl.tick(seconds, signal?.owner, signal?.age, signal?.pinned);
    gl.orient(light.wind);
    gl.begin(1, light.sun, light.inner, scene.warmth);
    scene.draw([0, 422, 0, 1], pan, tilt);
    gl.finish(light.sun, light.inner, scene.warmth);
  }
  function schedule() {
    if (!raf && !destroyed && !failed && !document.hidden) raf = requestAnimationFrame(update);
  }
  function update(now: number) {
    raf = 0;
    guard(() => {
      const dt = Math.max(0, Math.min(0.36, (now - last) / 1000));
      if (flight) {
        last = now;
        flight(now);
      } else if (dirty) {
        dirty = false;
        draw();
      } else if (!paused && !arrival && !drag && !reduce && dt >= 0.029) {
        last = now;
        seconds += dt;
        if (dt > 0.09) slow++;
        else slow = 0;
        if (slow === 9 && dpr > 1.5) {
          dpr = 1.5;
          resize();
        }
        if (tour) advanceTour(now);
        else if (now > resumeAt && !pinned) {
          const ease = smooth((now - resumeAt) * 0.001);
          if (scene.node === root) pan += dt * 0.055 * ease;
          else {
            const next = 0.047 * Math.sin(seconds * 0.25) + 0.013 * Math.sin(seconds * 0.44);
            pan += (next - offset) * ease;
            offset = next;
          }
        }
        if (!arrival && !flight) draw();
      }
      if (flight || (!paused && !arrival && !drag && !reduce)) schedule();
    });
  }
  function resize() {
    const w = host.clientWidth,
      h = host.clientHeight;
    if (!w || !h) return;
    canvas.width = Math.max(32, Math.round(w * dpr));
    canvas.height = Math.max(32, Math.round(h * dpr));
    marks.measure();
    if (scene && !flight) {
      if (arrival) approach(arrival, arrival.progress);
      else draw();
    }
  }
  function tween(duration: number, drawFrame: (t: number) => void, done: () => void) {
    let start: number | undefined;
    const move = (now: number) => {
      start ??= now;
      const t = reduce || !duration ? 1 : Math.min(1, (now - start) / duration);
      drawFrame(t);
      if (t === 1) {
        flight = null;
        done();
      }
    };
    flight = move;
    if (reduce || !duration) move(performance.now());
    else schedule();
  }
  function remember() {
    views.set(scene.node.id, { angle: pan, pitch: tilt });
  }
  function dismissPreview() {
    if (!preview) return;
    // While the card is open only the turn towards its branch can be in progress.
    flight = null;
    pinned = null;
    preview = null;
    events.preview(null);
    resumeAt = performance.now() + 1250;
  }
  function make(n: TreeNode, focus?: TreeNode) {
    const view = makeScene(n, gl);
    const prev = views.get(n.id);
    const best = view.circuit ? view.targets.find((s) => (focus ? s.node === focus : s.node.got > 0)) : undefined;
    return {
      ...view,
      angle: focus && best ? best.order : (prev?.angle ?? best?.order ?? 0),
      pitch: prev?.pitch ?? 0,
    };
  }
  function land(view: View, notify = true) {
    scene = view;
    pending = null;
    drag = null;
    dismissPreview();
    host.classList.remove("in-flight");
    pan = scene.angle;
    tilt = scene.pitch;
    offset = 0;
    resumeAt = performance.now() + 1500;
    marks.bind(scene);
    draw();
    if (notify) events.focus(scene.node);
    schedule();
  }
  function watch(value: boolean) {
    quiet = value;
    if (value) dismissPreview();
    events.quiet(quiet);
    if (scene && !flight && !arrival) draw();
  }
  function stopTour() {
    tour = null;
    events.subtitle(null);
    watch(false);
  }
  function advanceTour(now: number) {
    if (!tour) return;
    const next = tour.path[0];
    if (!next) {
      const item = tour.item;
      stopTour();
      if (item) show(scene.node, item);
      return;
    }
    const site = scene.targets.find((s) => s.node === next);
    if (!site) {
      const end = tour.path.at(-1) ?? next,
        item = tour.item;
      stopTour();
      seek(end.id, item);
      return;
    }
    if (tour.at === null) {
      events.subtitle(scene.node);
      tour.at = now;
      tour.pan = pan;
      tour.tilt = tilt;
      tour.step = scene.circuit ? -scene.displacement!(site, pan) : 0;
    }
    const hold = scene.circuit ? Math.min(4.6, 2.25 + 0.085 * Math.abs(tour.step)) : 2.25;
    const u = Math.min(1, (now - tour.at) / (hold * 1000));
    if (scene.node !== root) {
      pan = tour.pan + tour.step * smooth(u) + 0.2 * Math.sin(2 * u * Math.PI) * Math.sin(u * Math.PI);
      tilt = tour.tilt + 0.052 * Math.sin(u * Math.PI);
    } else pan = tour.pan + 0.055 * (now - tour.at) * 0.001;
    if (u === 1) {
      tour.path.shift();
      tour.at = null;
      if (!next.ch.length || (!tour.path.length && tour.item)) {
        const item = tour.item;
        stopTour();
        show(next, item);
      } else enter(site);
    }
  }
  // The shared knot is held at a known screen position during the push.
  // Both frames give the same coordinates for the same piece of wood:
  // parentSpace = site.origin + childSpace * site.s.
  function travel(old: View, child: View, reverse: boolean, done: () => void) {
    const site = old.targets.find((o) => o.node === child.node)!,
      s = site.s,
      outer = old.node === root;
    const duration = reduce ? 0 : 2800;
    const origin = outer ? base.map((v, i) => site.p[i] - s * v) : site.origin!;
    const alignment = outer ? 0 : old.circuit ? old.displacement!(site, old.angle) : old.angle;
    const anchor = site.p;
    host.classList.add("in-flight");
    tween(
      duration,
      (e) => {
        const t = reverse ? 1 - e : e;
        const face = smooth(t / 0.19),
          u = outer ? smooth(t) : smooth((t - 0.17) / 0.825);
        const zoom = Math.pow(1 / s, u);
        const yaw = old.angle - face * alignment;
        const aim = old.pitch * (1 - face);
        const blend = outer ? smooth((t - 0.29) / 0.55) : smooth((t - 0.52) / 0.4);
        const pos = anchor[1] + (575 - anchor[1]) * u - 68 * Math.sin(Math.PI * u);
        // Centre the chosen canopy patch in projected space, avoiding a
        // sideways excursion when a small kingdom is approached.
        const k = (1 - 1 / zoom) / (1 - s);
        const cam = outer
          ? [origin[0] * k, 422 + (origin[1] + 422 * s - 422) * k, origin[2] * k, zoom]
          : [anchor[0] * (1 - (1 - u) / zoom), anchor[1] - (pos - 422) / zoom, anchor[2] * u, zoom];
        const local = [...origin.map((x, i) => (cam[i] - x) / s), zoom * s];
        if (outer) {
          // No shared branch exists in the decorative overview. Follow the
          // incoming bark from the bottom edge while its fork comes into focus.
          const w = local[3];
          local[1] = 904 - 482 / w;
          local[0] *= smooth((w - 0.32) / 0.64);
          local[2] *= smooth((w - 0.45) / 0.52);
        }
        const bearing = child.circuit
          ? child.angle - child.targets.length * Math.round(child.angle / child.targets.length)
          : child.angle;
        const targetAngle = bearing * (child.circuit ? 1 : smooth((t - 0.72) / 0.28));
        const targetPitch = child.pitch * smooth((t - 0.72) / 0.28);
        gl.tick(seconds + e * duration * 0.001);
        const from = lightFor(old, yaw, aim),
          to = lightFor(child, targetAngle, targetPitch);
        gl.orient(from.wind);
        gl.begin(1, from.sun, from.inner, old.warmth);
        if (blend < 1) {
          if (outer) old.draw(cam, yaw, aim);
          else old.draw(cam, yaw, aim, 1, 1, site, blend);
        }
        if (blend > 0) {
          gl.orient(to.wind);
          gl.begin(blend, to.sun, 1, child.warmth);
          child.draw(
            local,
            targetAngle,
            targetPitch,
            outer ? smooth((t - 0.405) / 0.43) : smooth((t - 0.535) / 0.24),
            smooth((t - 0.44) / 0.4),
          );
        }
        gl.blendLight(from, to, blend);
      },
      () => {
        seconds += duration * 0.001;
        done();
      },
    );
  }

  function approach(state: Arrival, t: number) {
    const d = smooth(t / 0.57),
      p = smooth((t - 0.39) / 0.61);
    state.progress = t;
    const heading = pan - state.delta * smooth(t / 0.43),
      pitch = tilt * (1 - d);
    const light = lightFor(scene, heading, pitch);
    const at = state.target;
    gl.tick(seconds + (reduce ? 0 : t));
    gl.orient(light.wind);
    gl.begin(1, light.sun, light.inner, scene.warmth);
    scene.draw([at[0] * d, 422 + (at[1] - 422) * d + 18 * d, at[2] * d, 1 + 1.75 * d], heading, pitch);
    gl.finish(light.sun, light.inner, scene.warmth);
    const blur = smooth((t - 0.315) / 0.445);
    canvas.style.filter = "blur(" + blur * 8.5 + "px)";
    canvas.style.transform = "scale(" + (1 + blur * 0.081) + ")";
    const style = host.parentElement!.style;
    style.setProperty(
      "--arrival-flash",
      String(0.91 * smooth((t - 0.16) / 0.34) * (1 - smooth((t - 0.5) / 0.45))),
    );
    style.setProperty("--arrival-wash", String(smooth((t - 0.18) / 0.72)));
    style.setProperty("--arrival-scale", String(0.71 + 0.29 * (1 - (1 - p) ** 3)));
    style.setProperty("--arrival-blur", (1 - p) ** 3 * 12 + "px");
    style.setProperty("--arrival-photo", String(smooth((t - 0.36) / 0.53)));
    style.setProperty("--arrival-caption", String(smooth((t - 0.64) / 0.34)));
    style.setProperty("--arrival-nav", String(smooth((t - 0.74) / 0.26)));
  }
  function show(node: TreeNode, item?: TreeCollectible) {
    const site = scene.targets.find((s) => s.node === node);
    let delta = 0,
      target = [0, 322, 0];
    if (site && scene.point) {
      const q = scene.displacement!(site, pan);
      delta = scene.circuit ? q : 0;
      target = scene.point(site, q - delta, 0.82);
      if (site.droplet) target = scene.projectPoint!(site.droplet, q - delta);
    }
    const a = (arrival = { node, delta, target, progress: 0 });
    events.arrival(node, item);
    if (node.own.some((e) => e.coverDisplayUrl))
      tween(
        1040,
        (t) => approach(a, t),
        () => {},
      );
  }
  function closePhoto() {
    const a = arrival;
    if (!a) return;
    const from = a.progress;
    tween(
      440 * from,
      (t) => approach(a, from * (1 - t)),
      () => {
        resetPhoto();
        draw();
        events.focus(scene.node);
        schedule();
      },
    );
  }
  function resetPhoto() {
    arrival = null;
    canvas.style.filter = "";
    canvas.style.transform = "";
    resumeAt = performance.now() + 1250;
  }
  function enter(site: Site) {
    dismissPreview();
    if (flight || arrival) return;
    if (!site.node.ch.length) {
      show(site.node);
      return;
    }
    remember();
    scene.angle = pan;
    scene.pitch = tilt;
    const next = (pending = make(site.node));
    travel(scene, next, false, () => {
      scene.free();
      land(next);
    });
  }
  function seek(id: string | null, item?: TreeCollectible, initializing = false) {
    dismissPreview();
    const node = id ? (byId.get(id) ?? root) : root;
    const end = node.ch.length === 0 ? node : null;
    const target = end?.parent ?? node;
    if (!item && scene && (arrival?.node ?? scene.node) === node && !flight) {
      watch(false);
      return;
    }
    flight = null;
    drag = null;
    tour = null;
    events.subtitle(null);
    dirty = false;
    pending?.free();
    pending = null;
    resetPhoto();
    if (quiet) watch(false);
    if (scene) remember();
    const next = make(target, end ?? undefined);
    scene?.free();
    land(next, !end && !item && !initializing);
    if (end || item) show(node, item);
  }
  function back() {
    if (quiet || tour) {
      stopTour();
      return;
    }
    if (arrival) {
      closePhoto();
      return;
    }
    if (preview) {
      dismissPreview();
      draw();
      schedule();
      return;
    }
    if (flight) {
      // Cancel a navigation back to its exact starting view.
      flight = null;
      pending?.free();
      pending = null;
      host.classList.remove("in-flight");
      draw();
      schedule();
      return;
    }
    if (!scene.node.parent) {
      events.leave();
      return;
    }
    remember();
    scene.angle = pan;
    scene.pitch = tilt;
    const parent = scene.node.parent;
    const next = (pending = make(parent, views.has(parent.id) ? undefined : scene.node));
    const finish = () => {
      scene.free();
      land(next);
    };
    if (!next.targets.some((s) => s.node === scene.node)) finish();
    else travel(next, scene, true, finish);
  }
  function locate(n: TreeNode, snap = false) {
    if (!n.parent || arrival || (flight && !preview)) return;
    dismissPreview();
    // Show the selected branch in its parent, even for a terminal species.
    // Jump close to a distant target before turning instead of spinning through every sibling.
    if (n.parent !== scene.node) {
      remember();
      const next = make(n.parent, n);
      scene.free();
      land(next);
    }
    const site = scene.targets.find((s) => s.node === n);
    preview = n;
    events.preview(n);
    // Incomplete taxonomies can attach directly to the root outside the eight painted slots.
    if (!site) return;
    const from = pan,
      alt = tilt;
    let d: number;
    if (scene.node === root) {
      // Take the shortest arc to bring the kingdom's anchor to the front.
      const turn = Math.atan2(-site.p[0], site.p[2]) + 0.24 - from;
      d = Math.atan2(Math.sin(turn), Math.cos(turn));
    } else {
      const target = from - scene.displacement!(site, from);
      d = (scene.circuit ? target : Math.max(-0.47, Math.min(0.47, target))) - from;
    }
    pinned = site;
    tween(
      snap ? 0 : Math.min(1600, 330 + Math.abs(d) * (scene.node === root ? 275 : 97)),
      (t) => {
        pan = from + d * smooth(t);
        tilt =
          alt * (1 - smooth(t)) -
          (scene.node === root ? 0 : 0.105 * Math.sin(t * Math.PI) * Math.min(1, Math.abs(d)));
        draw();
      },
      () => {
        offset = 0;
      },
    );
  }
  canvas.onpointerdown = (e) => {
    if (tour) {
      stopTour();
      return;
    }
    if (arrival || (flight && !preview) || paused || drag) return;
    if (preview) flight = null;
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, pan, tilt, pointer: e.pointerId };
  };
  canvas.onpointermove = (e) => {
    if (!drag || drag.pointer !== e.pointerId) return;
    const dx = ((e.clientX - drag.x) * 390) / canvas.clientWidth;
    const dy = ((e.clientY - drag.y) * 844) / canvas.clientHeight;
    if (Math.hypot(dx, dy) > 5) dismissPreview();
    pan =
      scene.node === root
        ? drag.pan + dx * 0.006
        : scene.circuit
          ? drag.pan + dx / 88
          : Math.max(-0.47, Math.min(0.47, drag.pan + dx * 0.002));
    tilt = Math.max(-0.24, Math.min(0.24, drag.tilt + dy * 0.002));
    dirty = true;
    schedule();
  };
  canvas.onpointerup = (e) => {
    if (!drag || drag.pointer !== e.pointerId) return;
    const tap = Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6;
    drag = null;
    resumeAt = performance.now() + 3200;
    schedule();
    if (!tap) return;
    if (quiet) {
      watch(false);
      return;
    }
    const box = host.getBoundingClientRect();
    const x = e.clientX - box.left,
      y = e.clientY - box.top;
    const anchor = marks.pickAnchor(x, y);
    if (anchor) {
      guard(() => enter(anchor));
      return;
    }
    const glint = marks.pickLight(scene, x, y, seconds);
    if (glint) {
      guard(() => (glint === pinned ? enter(glint) : locate(glint.node)));
      return;
    }
    const site = marks.pick(scene, x, y);
    if (site) guard(() => enter(site));
    else if (preview) guard(back);
    else watch(true);
  };
  canvas.onpointercancel = () => {
    drag = null;
    schedule();
  };
  function dispose() {
    if (scene) remember();
    destroyed = true;
    controller.abort();
    observer.disconnect();
    cancelAnimationFrame(raf);
    pending?.free();
    scene?.free();
    gl.dispose();
    host.replaceChildren();
  }
  const observer = new ResizeObserver(() => guard(resize));
  observer.observe(host);
  document.addEventListener(
    "visibilitychange",
    () => {
      last = performance.now();
      schedule();
    },
    { signal },
  );
  canvas.addEventListener("webglcontextlost", fail, { signal });
  guard(() => {
    resize();
    const item =
      initial && initialEntry
        ? byId.get(initial)?.own.find((e) => e.id === initialEntry.id && e.track === initialEntry.track)
        : undefined;
    seek(initial, item, true);
    if (selection && !arrival) locate(selection, true);
  });
  return {
    dispose,
    redraw: draw,
    back: () => guard(back),
    locate: (n: TreeNode) => guard(() => locate(n)),
    openPreview: () =>
      guard(() => {
        if (pinned) enter(pinned);
        else if (preview) seek(preview.id);
      }),
    shuffle: () =>
      guard(() => {
        if (flight || arrival || paused || quiet || drag) return;
        const next = pickFootprint(scene.node);
        if (next) locate(next);
      }),
    seek: (id: string | null, item?: TreeCollectible) => guard(() => seek(id, item)),
    active: () => arrival?.node ?? scene?.node,
    pause: (value: boolean) => {
      paused = value;
      if (value) dismissPreview();
      if (!value) {
        last = performance.now();
        dirty = true;
        schedule();
      }
    },
    watch: () => watch(!quiet),
    play: () => {
      if (reduce || tour || flight || arrival) return;
      watch(true);
      tour = { ...session.route(scene.node), at: null, pan, tilt, step: 0 };
      if (!tour.path.length && tour.item) {
        advanceTour(performance.now());
        return;
      }
      events.subtitle(scene.node);
      schedule();
    },
    step: (direction: number) => {
      if (flight || arrival || !scene.circuit) return;
      const count = scene.targets.length;
      const site = scene.targets[(((Math.round(pan) + direction) % count) + count) % count];
      guard(() => locate(site.node));
    },
  };
}
