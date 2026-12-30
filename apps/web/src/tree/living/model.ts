import { t, formatRank } from "@biotrace/messages";
import { RANKS, chainOf, orderKids, type TreeNode } from "../treeModel";
const order = new WeakMap<TreeNode, TreeNode[]>();
export function children(n: TreeNode) {
  if (!order.has(n)) order.set(n, orderKids(n.ch));
  return order.get(n)!;
}
export function countOf(n: TreeNode) {
  const groups = RANKS.map(() => 0);
  for (const c of n.ch) if (c.src !== "filler") groups[c.lvl]++;
  return groups
    .flatMap((count, i) => (count ? [t("tree3d.childGroup", { count, rank: formatRank(RANKS[i]) })] : []))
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
    (n.got ? 100 : 0) + n.lvl * 4 + (n.coverUrl ? 1 : 0) + (n.own.some((e) => e.track === "wild") ? 1 : 0);
  const end = candidates.reduce((a, b) => (priority(a) >= priority(b) ? a : b));
  const path = chainOf(end);
  return path.slice(path.indexOf(start) + 1);
}
