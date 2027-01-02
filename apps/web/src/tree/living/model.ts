import { t } from "@biotrace/messages";
import { chainOf, orderKids, rankLabel, type SpeciesTree, type TreeCollectible, type TreeNode } from "../treeModel";
import type { AtlasCamera } from "../TreeScene";
const order = new WeakMap<TreeNode, TreeNode[]>();
export function children(n: TreeNode) {
  if (!order.has(n)) order.set(n, orderKids(n.ch));
  return order.get(n)!;
}
export function countOf(n: TreeNode) {
  const groups = new Map<string, number>();
  for (const c of n.ch) if (c.src !== "filler") groups.set(c.rank, (groups.get(c.rank) ?? 0) + 1);
  return [...groups]
    .map(([rank, count]) => t("tree3d.childGroup", { count, rank: rankLabel(rank) }))
    .join(" · ");
}
// One ticket per branch, including ancestors and leaves. Keep the history
// local to this tree, releasing the oldest exclusion first on small trees.
export function footprintPicker(nodes: Iterable<TreeNode>) {
  const candidates = Array.from(nodes).filter((n) => n.parent && n.got > 0);
  const recent: TreeNode[] = [];
  return (current: TreeNode) => {
    if (!candidates.length) return null;
    let choices = candidates.filter((n) => !recent.includes(n));
    if (choices.length > 1) choices = choices.filter((n) => n !== current);
    const chosen = choices[Math.floor(Math.random() * choices.length)];
    recent.push(chosen);
    if (recent.length >= candidates.length || recent.length > 5) recent.shift();
    return chosen;
  };
}
// Choose a route by actual depth and collection membership. Empty collections can still explore the shared backbone.
export function tourPath(start: TreeNode) {
  const candidates: TreeNode[] = [];
  function visit(n: TreeNode) {
    if (!n.ch.length) {
      candidates.push(n);
      return;
    }
    for (const c of children(n)) visit(c);
  }
  visit(start);
  const priority = (n: TreeNode) =>
    (n.got ? 100 : 0) + chainOf(n).length * 4 + (n.coverUrl ? 1 : 0) + (n.own.some((e) => e.track === "wild") ? 1 : 0);
  const end = candidates.reduce((a, b) => (priority(a) >= priority(b) ? a : b));
  const path = chainOf(end);
  return path.slice(path.indexOf(start) + 1);
}

export type Route = { path: TreeNode[]; item?: TreeCollectible };
export type TreeSession = ReturnType<typeof treeSession>;

// Navigation is shared. Camera coordinates and paging belong to each drawing.
export function treeSession(tree: SpeciesTree) {
  const recent: TreeCollectible[] = [];
  function route(start: TreeNode): Route {
    const photos: { node: TreeNode; item: TreeCollectible }[] = [];
    const visit = (node: TreeNode) => {
      if (!node.got) return;
      for (const item of node.own) if (item.coverDisplayUrl) photos.push({ node, item });
      for (const child of node.ch) visit(child);
    };
    visit(start);
    if (!photos.length) return { path: tourPath(start) };
    // If all photos here have played, let the least recently seen one return first.
    const fresh = photos.filter((p) => !recent.includes(p.item));
    const { node, item } = fresh.length
      ? fresh[Math.floor(Math.random() * fresh.length)]
      : photos.reduce((a, b) => (recent.indexOf(a.item) < recent.indexOf(b.item) ? a : b));
    if (recent.includes(item)) recent.splice(recent.indexOf(item), 1);
    recent.push(item);
    if (recent.length > 5) recent.shift();
    const path = chainOf(node);
    return { item, path: path.slice(path.indexOf(start) + 1) };
  }
  return {
    painting: new Map<string, { angle: number; pitch: number }>(),
    atlas: new Map<string, AtlasCamera>(),
    pick: footprintPicker(tree.byId.values()),
    route,
  };
}
