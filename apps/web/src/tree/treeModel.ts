/**
 * 物种树的节点模型：把「静态全景骨架」和「我的收集」合并成一棵树。
 *
 * ── 节点来源（2026-09-08 起） ────────────────────────────────
 *   backbone  界→门→纲→目，来自 GBIF，人人相同，内置不查库，八界全导
 *   grown     个人收录带回的完整名录父链，含各亚级；缺名录的旧条目仍走七级。
 *
 * 根系三界（细菌/古菌/病毒）的门/纲/目真数据已于 2026-09-08 入库，
 * 科属种照旧动态生长。历史上根系曾整段用 filler 假枝表达
 * （ROOT_KINGDOMS + growFiller），已删；总览的根区形态由渲染层
 * 写死参数接管（TreeScene rootBushOn，机制见
 * docs/features/物种树.md §6）。
 * 万一真拍到蓝藻水华：条目自带完整 taxonomy，会命中真骨架门枝。
 *
 * 名录节点一律用 taxonId。以下旧键只供静态骨架、旧条目和历史链接使用。
 * ── 旧 id 的形式：`<rank序号>:<拉丁名>` ───────────────────
 * rank 必须参与，因为拉丁名在同一界内会重复（单型分类单元）：
 *   Diplura 纲 ← Arthropoda      「双尾纲」
 *   Diplura 目 ← Diplura(纲)     「双尾目」，父是同名的纲
 * 不带 rank 的话这些节点会自己当自己的父级 → 建树成环。
 */
import { t } from "@biotrace/messages";
import { isCatalogId, type CatalogNode, type CatalogTaxon, type CollectionTaxonomy, type Taxonomy } from "../api";
import { taxonDisplay, taxonText } from "../taxonDisplay";
export { taxonRankLabel as rankLabel } from "../taxonDisplay";
import { BACKBONE_ZH } from "../data/backboneZh";
import backboneRaw from "../data/backbone.json";

export const RANKS = ["kingdom", "phylum", "class", "order", "family", "genus", "species"] as const;
export type Rank = (typeof RANKS)[number];

/** 树上挂的收集卡。野生 / 宠物同一种节点，不新开枝。 */
export type TreeCollectible = {
  id: string;
  track: "wild" | "pet";
  taxonKey: string;
  commonName: string | null;
  scientificName: string | null;
  coverDisplayUrl: string | null;
  coverObservationId?: string | null;
  taxonomy?: CollectionTaxonomy | null;
  sightingCount?: number;
};

export type TreeCollectibleInput = Omit<TreeCollectible, "track"> & { track?: "wild" | "pet" };

export function toTreeCollectible(
  e: Omit<TreeCollectible, "track">,
  track: "wild" | "pet",
): TreeCollectible {
  return {
    id: e.id,
    track,
    taxonKey: e.taxonKey,
    commonName: e.commonName,
    scientificName: e.scientificName,
    coverDisplayUrl: e.coverDisplayUrl,
    coverObservationId: e.coverObservationId,
    taxonomy: e.taxonomy ?? null,
    sightingCount: e.sightingCount,
  };
}

/** 三段式分区。见 docs/features/物种树.md「高度即可及性」相关附录。 */
export type Zone = "crown" | "basal" | "root";

export type TreeNode = {
  id: string;
  /** 旧版画面参数的索引，不表示真实阶元或是否可下钻。 */
  lvl: number;
  rank: string;
  speciesId: string | null;
  la: string;
  /** 中文名；没有通行中译时为 null，界面显示拉丁名 */
  zh: string | null;
  kingdom: string;
  zone: Zone;
  src: "backbone" | "grown" | "filler";
  parent: TreeNode | null;
  ch: TreeNode[];
  /** 该支下的收集条目数（自底向上累加） */
  got: number;
  speciesCount: number;
  subspeciesCount: number;
  /** 旧接口未给次数时不推断。 */
  sightingCount: number | null;
  hasCatalog: boolean;
  /** 住在这一级的条目（识别只到科时就住在科级；同种可同时有野生卡和宠物卡） */
  own: TreeCollectible[];
  /** 代表照片 */
  coverUrl: string | null;
  /** 末端且非种：数据不再细分（如 filler 枝梢） */
  term: boolean;
  /** 在父级 ch 中的序号。渲染层用它做确定性的方位/扰动。 */
  sib: number;
  /**
   * 装饰性叶片数。
   *
   * 为什么必须有：骨架只到「目」，目下面没有真实节点，
   * 全树总览时树冠会是一把光秃的枝 —— 而雄伟感恰恰来自海量叶点。
   * 所以骨架末端要生成表达规模的假叶簇（这就是「机制 2」）。
   * 数量由 id 的 hash 定，形态因此恒定：同一个目永远长成同一个样子。
   */
  fillLeaves: number;
};

type RawDoc = {
  ranks: string[];
  zones: Record<string, string>;
  fields: string[];
  nodes: (string | number | null)[][];
};

const DOC = backboneRaw as unknown as RawDoc;

export function nodeId(lvl: number, la: string) {
  return `${lvl}:${la}`;
}

export function labelOf(n: TreeNode) {
  return n.zh ?? n.la;
}

export function recordName(e: TreeCollectible) {
  return taxonDisplay(e).title ?? t("tree3d.unnamed");
}

export function isDomestic(e: TreeCollectible) {
  return e.taxonomy?.bt ? e.taxonomy.bt.identity === "D" : e.track === "pet";
}

/** 种本身也可以有下级。图谱只把没有下级的种和种下节点绘成叶片。 */
export function isTreeLeaf(n: TreeNode) {
  return n.speciesId !== null && !n.ch.length;
}

export function collectionSummary(n: TreeNode) {
  if (!n.hasCatalog) return "";
  const parts = [t("tree3d.direct", { count: n.own.length }),
    t("tree3d.diversity", { species: n.speciesCount, subspecies: n.subspeciesCount })];
  if (n.sightingCount != null) parts.push(t("collection.encounters", { count: n.sightingCount }));
  return parts.join(" · ");
}

/** 一茬最多几根可认的子枝。和总览 8 界同一只手数，不是某个类群的特例。 */
export const FAN_BATCH = 8;

/**
 * 每一级分茬、展开共用的排序：有权威中文的在前，没有的排后面。
 * 同组内保持建树时的 sib，形态稳定。
 */
export function orderKids(kids: TreeNode[]): TreeNode[] {
  return kids.slice().sort((a, b) => {
    const az = a.zh ? 0 : 1;
    const bz = b.zh ? 0 : 1;
    if (az !== bz) return az - bz;
    if (a.sib !== b.sib) return a.sib - b.sib;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export function batchKids(kids: TreeNode[], page: number) {
  const ordered = orderKids(kids);
  const pages = Math.max(1, Math.ceil(ordered.length / FAN_BATCH));
  /* 不绕圈。最后一茬没有「下一批」，第一茬没有「上一批」。 */
  const p = Math.max(0, Math.min(pages - 1, page | 0));
  const start = p * FAN_BATCH;
  return {
    ordered,
    shown: ordered.slice(start, start + FAN_BATCH),
    pages,
    page: p,
  };
}

function mkNode(o: Partial<TreeNode> & { id: string; lvl: number; la: string }): TreeNode {
  return {
    rank: RANKS[o.lvl] ?? "",
    speciesId: RANKS[o.lvl] === "species" ? o.id : null,
    zh: null,
    kingdom: "",
    zone: "crown",
    src: "backbone",
    parent: null,
    ch: [],
    got: 0,
    speciesCount: 0,
    subspeciesCount: 0,
    sightingCount: 0,
    hasCatalog: false,
    own: [],
    coverUrl: null,
    term: false,
    sib: 0,
    fillLeaves: 0,
    ...o,
  };
}

/** 确定性 hash → [0,1)。必须用 imul：普通乘法超过 2^53 会丢低位使 hash 退化。 */
function h01(a: number, b: number) {
  let x = (Math.imul(a, 374761393) + Math.imul(b, 668265263)) | 0;
  x = Math.imul(x ^ (x >>> 15), 2246822519);
  x = Math.imul(x ^ (x >>> 13), 3266489917);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

function strHash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export type SpeciesTree = {
  root: TreeNode;
  /** id → 节点，用于 URL ↔ 焦点互转 */
  byId: Map<string, TreeNode>;
  /** 旧链接单独索引，不重复参与漫游抽选和遍历。重名不默认选第一条。 */
  aliases: Map<string, TreeNode | null>;
  totalGot: number;
  /** 骨架节点数（不含 filler） */
  realCount: number;
};

/**
 * 建树。
 * 骨架先铺开，再把收集条目挂上去；条目路径上缺失的层级即时补出（src="grown"）。
 */
export function buildSpeciesTree(entries: TreeCollectibleInput[], browse: CatalogNode[][] = []): SpeciesTree {
  const F: Record<string, number> = {};
  DOC.fields.forEach((f, i) => (F[f] = i));
  const byId = new Map<string, TreeNode>();

  const root = mkNode({ id: "root", lvl: -1, la: "Vita", zh: t("tree3d.rootLife"), src: "backbone" });

  // ── 1. 骨架 ──
  for (const row of DOC.nodes) {
    const id = row[F.id] as string;
    const la = row[F.la] as string;
    const lvl = row[F.rank] as number;
    const kingdom = row[F.kingdom] as string;
    const n = mkNode({
      id,
      lvl,
      la,
      zh: BACKBONE_ZH[id] ?? (row[F.zh] as string | null) ?? null,
      kingdom,
      zone: (DOC.zones[kingdom] as Zone) ?? "crown",
      src: "backbone",
    });
    byId.set(id, n);
  }
  for (const row of DOC.nodes) {
    const n = byId.get(row[F.id] as string)!;
    const pid = row[F.parentId] as string | null;
    const p = pid ? byId.get(pid) : null;
    n.parent = p ?? root;
    (p ?? root).ch.push(n);
  }

  // ── 2. 根系三界界节点：来自骨架本身（2026-09-08 起八界全导），
  //       其下门/纲/目为真数据；不再有 filler 假枝 ──

  /* 骨架导出按 (rank, id) 字母序排节点，root.ch 因此变成八界字母序。
     但渲染层的方位种子（sib）与根区发牌角都以 ch 顺序为准 —— 顺序一变，
     树冠相位与根系摆位全变，第一屏几何指纹就破了。这里钉回改造前的
     顺序：五界骨架字母序 + 三界追加（ROOT_KINGDOMS 的书写序）。 */
  const ROOT_ORDER = [
    "Animalia", "Chromista", "Fungi", "Plantae", "Protozoa",
    "Bacteria", "Archaea", "Viruses",
  ];
  root.ch.sort((a, b) => {
    const ai = ROOT_ORDER.indexOf(a.la), bi = ROOT_ORDER.indexOf(b.la);
    return (ai < 0 ? ROOT_ORDER.length : ai) - (bi < 0 ? ROOT_ORDER.length : bi);
  });

  const realCount = byId.size;

  // ── 3. 先按名录定父链，再接旧条目。两种卡共享节点，各自保留路由和封面。 ──
  const aliases = new Map<string, TreeNode | null>();
  const legacy: TreeCollectible[] = [];
  const cards = new Set<string>();
  for (const e of entries) {
    if (!e.taxonomy) continue;
    const bt = e.taxonomy.bt;
    const item = toTreeCollectible(e, e.track ?? (bt?.identity === "D" ? "pet" : "wild"));
    if (!bt) {
      legacy.push(item);
      continue;
    }
    const key = bt.taxonId + ":" + bt.identity;
    if (cards.has(key)) continue;
    const node = attachCatalog(root, byId, aliases, bt);
    if (!node) {
      legacy.push(item);
      continue;
    }
    cards.add(key);
    node.own.push(item);
  }
  // Browsing the catalogue never appends a collectible or increments got.
  for (const path of browse) {
    const leaf = path.at(-1);
    if (leaf) attachCatalog(root, byId, aliases, { ...leaf, lineage:path });
  }
  for (const e of legacy) attachEntry(root, byId, aliases, e, e.taxonomy!);

  // 种级俗名：只养狗写「家犬」；有野狼则写「狼」。不新开节点。
  applyCollectedSpeciesZh(root);

  // ── 4. 自底向上累加 got / 选封面 ──
  rollup(root);
  // ── 5. 序号 + 装饰性叶片 ──
  finalize(root, 0);
  // 树冠三界叶量拉齐：不跟真实末端数走（动物 659 端 vs 植物 253）。
  equalizeCrownFoliage(root);

  return { root, byId, aliases, totalGot: root.got, realCount };
}

/**
 * 每个末端枝挂多少装饰叶。
 *
 * 数值偏大是有意的：骨架只有 4 层（界→目），比原型的 6 层少两级分叉，
 * 末端枝数量少得多。要靠每枝多挂叶才能凑出雾状树冠的密度 ——
 * 「雄伟感来自海量叶点」是这棵树的立命之本（见 §4.3）。
 */
const FILL_LEAF_BY_LVL = [0, 30, 40, 58, 26, 14, 0];

function finalize(n: TreeNode, sib: number) {
  n.sib = sib;
  if (n.ch.length === 0 && n.lvl >= 0 && !isTreeLeaf(n)) {
    // 末端且不是种 → 用假叶簇表达「这里有很多物种，你还没走进去」
    const seed = strHash(n.id);
    const base = FILL_LEAF_BY_LVL[n.lvl] ?? 12;
    n.fillLeaves = Math.max(6, Math.round(base * (0.55 + 0.9 * h01(seed, 17))));
  }
  n.ch.forEach((c, i) => finalize(c, i));
}

/**
 * 树冠三界的装饰叶总量拉到同一预算。
 *
 * 每枝叶数仍由 hash 定（同一目永远同形），但三蓬雾的总量不跟骨架末端数走。
 * 这是视觉作弊，不是「把动物画小」：植物 / 真菌同样按这个预算画。
 */
const CROWN_FILL_BUDGET = 12000;

function countFillLeaves(n: TreeNode): number {
  let s = n.fillLeaves;
  for (const c of n.ch) s += countFillLeaves(c);
  return s;
}

function scaleFillLeaves(n: TreeNode, k: number) {
  if (n.fillLeaves > 0) n.fillLeaves = Math.max(6, Math.round(n.fillLeaves * k));
  for (const c of n.ch) scaleFillLeaves(c, k);
}

function equalizeCrownFoliage(root: TreeNode) {
  for (const k of root.ch) {
    if (k.zone !== "crown") continue;
    const t = countFillLeaves(k);
    if (t < 1) continue;
    scaleFillLeaves(k, CROWN_FILL_BUDGET / t);
  }
}

/** 兼容旧单键及更早的拉丁名路径。允许路径中插入新阶元，但不猜测重名目标。 */
export function resolveTreeNode(tree: SpeciesTree, id: string | null): TreeNode | undefined {
  if (!id) return tree.root;
  if (tree.aliases.has(id)) return tree.aliases.get(id) ?? undefined;
  const exact = tree.byId.get(id);
  if (exact) return exact;
  const path = id.split("/").filter(Boolean);
  let match: TreeNode | undefined;
  for (const node of tree.byId.values()) {
    if (node.la !== path.at(-1)) continue;
    let index = 0;
    for (const ancestor of chainOf(node)) {
      if (ancestor.la === path[index]) index++;
    }
    if (index !== path.length) continue;
    if (match) return undefined;
    match = node;
  }
  return match;
}

type CatalogPath = CatalogNode & Pick<CatalogTaxon, "lineage">;
function catalogPath(bt: CatalogPath): CatalogNode[] | null {
  if (!Array.isArray(bt.lineage)) return null;
  // 接受含自身的全链，也能读仅含祖先的早期快照。卡面名取对应身份。
  const nodes = bt.lineage.slice();
  if (nodes.at(-1)?.taxonId === bt.taxonId) nodes.pop();
  nodes.push(bt);
  const seen = new Set<string>();
  for (const node of nodes) {
    if (!node || !isCatalogId(node.taxonId) || seen.has(node.taxonId) ||
      !node.rank?.trim() || !node.name?.trim() || isCatalogId(node.name.trim())) return null;
    seen.add(node.taxonId);
  }
  return nodes;
}

function attachCatalog(
  root: TreeNode,
  byId: Map<string, TreeNode>,
  aliases: SpeciesTree["aliases"],
  bt: CatalogPath,
) {
  const path = catalogPath(bt);
  if (!path) return null;
  let parent = root;
  for (const part of path) {
    const id = part.taxonId;
    const known = byId.get(id);
    if (known) {
      if (known.parent !== parent) return null;
      parent = known;
      continue;
    }
    const rank = part.rank.trim().toLowerCase().replace(/[\s_-]+/g, "");
    const la = part.name.trim();
    const display = taxonText(part.displayName);
    const zh = display !== la ? display : null;
    const primary = RANKS.indexOf(rank as Rank);
    const kingdom = rank === "kingdom" || parent === root ? la : parent.kingdom;
    const lvl = primary >= 0 ? primary : part.speciesId ? 7 : Math.max(0, parent.lvl);
    const legacyId = primary >= 0 || (rank === "domain" && la in DOC.zones)
      ? nodeId(Math.max(0, primary), la) : null;
    const old = legacyId ? byId.get(legacyId) : undefined;
    // 只复用同界尚未认领的静态骨架。真实链在纲和目之间插入亚纲时，整枝随目移动。
    const reuse = old?.src === "backbone" && old.kingdom === kingdom && !old.hasCatalog;
    const node = reuse ? old : mkNode({ id, la, lvl, kingdom, src: "grown" });
    if (reuse) {
      byId.delete(old.id);
      node.id = id;
    }
    if (node.parent !== parent) {
      if (node.parent) node.parent.ch = node.parent.ch.filter(c => c !== node);
      node.parent = parent;
      parent.ch.push(node);
    }
    node.rank = rank;
    node.hasCatalog = true;
    node.speciesId = rank === "species" ? id : part.speciesId ?? null;
    node.zh = zh ?? node.zh;
    node.zone = (DOC.zones[kingdom] as Zone) ?? parent.zone;
    byId.set(id, node);
    if (legacyId) aliases.set(legacyId, aliases.has(legacyId) || (old && !reuse) ? null : node);
    parent = node;
  }
  return parent;
}

/** 条目最细的可靠阶元 = 它「住」在哪一级。 */
function homeLvl(tax: Taxonomy): number {
  for (let i = RANKS.length - 1; i >= 0; i--) {
    if (taxonText(tax[RANKS[i]]?.name_la)) return i;
  }
  return -1;
}

/**
 * 把一个条目挂到树上。
 *
 * 难点：条目的 taxonomy 路径和骨架不一定对得上 ——
 * GBIF 骨架里没有 Reptilia / Actinopterygii（鱼类的目直接挂在门下），
 * 而 AI 识别给的 taxonomy 里可能有 class="Reptilia"。
 * 所以逐级查找时**允许跳级**：某一级在骨架里找不到就跳过，
 * 用下一级继续找父节点，都找不到才即时补建。
 */
function attachEntry(
  root: TreeNode,
  byId: Map<string, TreeNode>,
  aliases: SpeciesTree["aliases"],
  e: TreeCollectible,
  tax: Taxonomy,
) {
  const home = homeLvl(tax);
  if (home < 0) return; // 未归位：连界都没有，不上树

  let cur = root;
  let lastMatched = -1;

  for (let lvl = 0; lvl <= home; lvl++) {
    const la = taxonText(tax[RANKS[lvl]]?.name_la);
    if (!la) continue;
    const id = nodeId(lvl, la);
    const alias = aliases.get(id);
    let n = byId.get(id) ?? (alias && (!cur.kingdom || alias.kingdom === cur.kingdom) ? alias : undefined);

    if (n) {
      // 命中骨架。若它不是 cur 的后代（跳级导致），仍以它为准 —— 骨架是权威
      cur = n;
      lastMatched = lvl;
      continue;
    }

    // 骨架里没有 → 即时补建（科/属/种一定走这里，因为骨架只到目）
    n = mkNode({
      id,
      lvl,
      la,
      zh: taxonText(tax[RANKS[lvl]]?.name_zh) || BACKBONE_ZH[id] || null,
      kingdom: cur.kingdom || la,
      zone: cur.zone,
      src: "grown",
      parent: cur,
    });
    byId.set(id, n);
    cur.ch.push(n);
    cur = n;
    lastMatched = lvl;
  }

  if (lastMatched < 0) return;
  cur.own.push(e);
}

/** 种级节点的中文名按收集来源选：宠物卡俗名优先于分类学父种名（狼/家犬）。 */
function applyCollectedSpeciesZh(n: TreeNode) {
  for (const c of n.ch) applyCollectedSpeciesZh(c);
  if (n.own.length === 0) return;
  if (n.hasCatalog) {
    const bt = (n.own.find(e => e.taxonomy?.bt?.identity === "O") ?? n.own[0]).taxonomy?.bt;
    const name = taxonText(bt?.displayName);
    if (name) n.zh = name === n.la ? null : name;
    return;
  }
  if (n.rank !== "species") return;
  const wild = n.own.find((e) => e.track !== "pet");
  const pet = n.own.find((e) => e.track === "pet");
  if (wild) {
    const name = taxonText(wild.commonName);
    if (name) n.zh = name;
    return;
  }
  const name = taxonText(pet?.commonName);
  if (name) n.zh = name;
}

function rollup(n: TreeNode): Set<string> {
  const species = new Set<string>();
  if (n.own.length && n.speciesId) species.add(n.speciesId);
  n.got = n.own.length;
  n.subspeciesCount = Number(n.rank === "subspecies" && n.got > 0);
  for (const e of n.own) {
    n.sightingCount = n.sightingCount == null || e.sightingCount == null ? null : n.sightingCount + e.sightingCount;
  }
  for (const c of n.ch) {
    for (const id of rollup(c)) species.add(id);
    n.hasCatalog ||= c.hasCatalog;
    n.got += c.got;
    n.subspeciesCount += c.subspeciesCount;
    n.sightingCount = n.sightingCount == null || c.sightingCount == null ? null : n.sightingCount + c.sightingCount;
  }
  n.speciesCount = species.size;
  if (!n.coverUrl) {
    const mine = n.own.find((e) => e.coverDisplayUrl);
    n.coverUrl = mine?.coverDisplayUrl ?? null;
  }
  if (!n.coverUrl) {
    for (const c of n.ch) {
      if (c.coverUrl) {
        n.coverUrl = c.coverUrl;
        break;
      }
    }
  }
  return species;
}

/** 从节点走到根的链，用于面包屑。 */
export function chainOf(n: TreeNode): TreeNode[] {
  const out: TreeNode[] = [];
  let c: TreeNode | null = n;
  while (c && c.lvl >= 0) {
    out.unshift(c);
    c = c.parent;
  }
  return out;
}

/** 该级下所有收集条目（含后代），用于详情视图。 */
export function collectEntries(n: TreeNode, cap = 400): TreeCollectible[] {
  const out: TreeCollectible[] = [];
  const walk = (x: TreeNode) => {
    if (out.length >= cap) return;
    for (const e of x.own) {
      out.push(e);
      if (out.length >= cap) return;
    }
    for (const c of x.ch) walk(c);
  };
  walk(n);
  return out;
}
