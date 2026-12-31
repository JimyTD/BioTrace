import { TreeScene } from "../TreeScene";
import type { SpeciesTree, TreeCollectible, TreeNode } from "../treeModel";
import { children, type TreeSession } from "./model";
import type { Events, TreeViewer } from "./viewer";

// Keep the original point cloud, fan geometry and page controls. Everything
// around the canvas (including the photo viewer) belongs to the common shell.
export function createAtlas(
  host: HTMLDivElement,
  tree: SpeciesTree,
  initial: string | null,
  reduce: boolean,
  events: Events,
  session: TreeSession,
  initialEntry?: Pick<TreeCollectible, "track" | "id">,
  selection?: TreeNode | null,
): TreeViewer {
  const { root, byId } = tree;
  let focus = root,
    preview: TreeNode | null = null,
    arrival: TreeNode | null = null;
  let paused = false,
    quiet = false,
    frame = 0;
  const scene = new TreeScene(
    host,
    root,
    {
      cameras: session.atlas,
      reduce,
      onPick(node) {
        if (quiet) stop();
        else enter(node);
      },
      onBlank() {
        if (quiet) stop();
        else if (preview) pin(null);
        else watch();
      },
      onTrace(node) {
        if (node === preview) enter(node);
        else locate(node);
      },
      onDrag() {
        if (preview) pin(null);
      },
      onFocus() {},
      onFailure: events.failure,
    },
    true,
  );

  function pin(node: TreeNode | null) {
    preview = node;
    scene.select(node);
    events.preview(node);
  }
  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    events.subtitle(null);
    quiet = false;
    events.quiet(false);
  }
  function watch() {
    if (quiet) return stop();
    pin(null);
    quiet = true;
    events.quiet(true);
  }
  function move(node: TreeNode, instant = false, child?: TreeNode) {
    if (node !== focus) scene.remember();
    focus = node;
    arrival = null;
    pin(null);
    scene.pause(paused);
    if (instant || reduce || !scene.settled) scene.jumpTo(node, child);
    else scene.goTo(node);
    events.focus(node);
  }
  function show(node: TreeNode, item?: TreeCollectible) {
    pin(null);
    arrival = node;
    scene.pause(true);
    events.arrival(node, item);
  }
  function enter(node: TreeNode) {
    if (node.ch.length) move(node);
    else show(node);
  }
  function seek(id: string | null, item?: TreeCollectible, startup = false) {
    stop();
    const node = (id && byId.get(id)) || root;
    const target = node.ch.length ? node : (node.parent ?? root);
    if (!startup) scene.remember();
    focus = target;
    arrival = null;
    scene.pause(paused);
    scene.jumpTo(target, node !== target ? node : startup ? (selection ?? undefined) : undefined);
    pin(startup ? (selection ?? null) : null);
    if (!node.ch.length || item) show(node, item);
    else if (!startup) events.focus(node);
  }
  function locate(node: TreeNode) {
    if (!node.parent || arrival || quiet) return;
    if (node.parent !== focus || !scene.settled) move(node.parent, true, node);
    pin(node);
  }
  function back() {
    if (quiet) stop();
    else if (arrival) {
      arrival = null;
      scene.pause(false);
      events.focus(focus);
    } else if (preview) pin(null);
    else if (focus.parent) move(focus.parent);
    else events.leave();
  }
  function play() {
    if (quiet || arrival || paused || reduce) return;
    const route = session.route(focus);
    watch();
    let start = 0;
    const advance = (now: number) => {
      if (!quiet) return;
      if (!scene.settled || document.hidden) {
        start = 0;
      } else if (!start) {
        start = now;
        if (route.path[0]) scene.reveal(route.path[0]);
        events.subtitle(focus);
      } else if (now - start >= 2350) {
        const next = route.path.shift();
        start = 0;
        events.subtitle(null);
        if (!next || !next.ch.length || (!route.path.length && route.item)) {
          stop();
          show(next ?? focus, route.item);
          return;
        }
        move(next);
      }
      frame = requestAnimationFrame(advance);
    };
    frame = requestAnimationFrame(advance);
  }
  const first = initial ? byId.get(initial) : undefined;
  const item = initialEntry && first?.own.find((e) => e.track === initialEntry.track && e.id === initialEntry.id);
  try {
    seek(initial, item, true);
  } catch (error) {
    scene.destroy();
    throw error;
  }
  return {
    back,
    seek,
    locate,
    watch,
    play,
    redraw: () => scene.paintNow(),
    active: () => arrival ?? focus,
    openPreview: () => {
      if (preview) enter(preview);
    },
    shuffle: () => {
      const next = session.pick(focus);
      if (next) locate(next);
    },
    step: (direction) => {
      if (quiet || arrival) return;
      const list = children(focus);
      const from = preview ? list.indexOf(preview) : direction < 0 ? 0 : -1;
      if (list.length) locate(list[(from + direction + list.length) % list.length]);
    },
    pause(value) {
      paused = value;
      if (value) pin(null);
      scene.pause(value || !!arrival);
    },
    dispose() {
      cancelAnimationFrame(frame);
      scene.remember();
      scene.destroy();
    },
  };
}
