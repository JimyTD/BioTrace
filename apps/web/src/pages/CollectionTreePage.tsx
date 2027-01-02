/**
 * 物种树页面。整页就是一棵 3D 树。
 *
 * ── URL 设计：单节点 id，不是路径链 ────────────────────────
 *   /collection/tree              全树
 *   /collection/tree/bt_…        名录节点
 *   /collection/tree/2%3AAves     旧鸟纲链接
 *
 * 旧实现用拉丁名链（/tree/Animalia/Chordata/Aves）。改成单 id 的理由：
 *   · 3D 树的展开只需要知道焦点，父链能从数据推出来（chainOf）
 *   · 骨架里拉丁名会重复（单型分类单元，纲与目同名），链式路径无法消歧
 *   · 链会很长，而 3D 树本来就靠场景本身表达"我在哪"
 *
 * 静态索引、3D 场景和种卡共用焦点。只有收录字段变化才重建 WebGL 场景。
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { t } from "@biotrace/messages";
import { api, type CollectionEntry, type PetCollectionEntry } from "../api";
import { useBackClose } from "../androidBack";
import { peekCollection, rememberCollection } from "../pageCache";
import { countTreeKingdoms } from "../treeBuild";
import { CollectionTreeIndex } from "../components/CollectionTreeIndex";
import { FieldIcon } from "../components/FieldIcon";
import { prefersReducedMotion } from "../motion";
import { useCatalogueBrowser } from "../tree/useCatalogueBrowser";
import { buildSpeciesTree, RANKS, resolveTreeNode, toTreeCollectible, type TreeCollectible } from "../tree/treeModel";

const LivingTree = lazy(() => import("../components/LivingTree"));

// Both card routes unmount the tree. Remember only the selection, never a stale photo or taxonomy.
let cardOrigin: {
  userId: string;
  focusId: string | null;
  indexed: boolean;
  entry: Pick<TreeCollectible, "track" | "id">;
} | null = null;

function sameTreeEntries(a: TreeCollectible[], b: TreeCollectible[]) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const left = a[i]!,
      right = b[i]!;
    if (
      left.id !== right.id ||
      left.track !== right.track ||
      left.taxonKey !== right.taxonKey ||
      left.commonName !== right.commonName ||
      left.scientificName !== right.scientificName ||
      left.sightingCount !== right.sightingCount ||
      left.coverObservationId !== right.coverObservationId ||
      left.coverDisplayUrl !== right.coverDisplayUrl
    )
      return false;
    if (
      left.taxonomy !== right.taxonomy &&
      (JSON.stringify(left.taxonomy?.bt) !== JSON.stringify(right.taxonomy?.bt) || RANKS.some((rank) => {
        const x = left.taxonomy?.[rank],
          y = right.taxonomy?.[rank];
        return x?.name_la !== y?.name_la || x?.name_zh !== y?.name_zh;
      }))
    )
      return false;
  }
  return true;
}

function mergeTreeEntries(wild: CollectionEntry[], pets: PetCollectionEntry[]): TreeCollectible[] {
  return [...wild.map((e) => toTreeCollectible(e, "wild")), ...pets.map((e) => toTreeCollectible(e, "pet"))];
}

export default function CollectionTreePage({ userId }: { userId: string }) {
  const splat = useParams()["*"];
  const focusId = useMemo(() => {
    const raw = (splat ?? "").split("/").filter(Boolean).join("/");
    // useParams 已经解码，保留学名中可能出现的字面百分号。
    return raw || null;
  }, [splat]);
  const navigate = useNavigate();
  const location = useLocation();
  const cached = peekCollection(userId);
  const [entries, setEntries] = useState<TreeCollectible[]>(() =>
    mergeTreeEntries(cached?.entries ?? [], cached?.petEntries ?? []),
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => !cached?.entries);
  const [unavailable, setUnavailable] = useState(() => !window.WebGL2RenderingContext);
  const [origin] = useState(() =>
    cardOrigin?.userId === userId && cardOrigin.focusId === focusId ? cardOrigin : null,
  );
  useEffect(() => {
    cardOrigin = null;
  }, []);
  const [indexed, setIndexed] = useState(() => unavailable || (origin?.indexed ?? prefersReducedMotion()));
  const fallback = useCallback(() => {
    setUnavailable(true);
    setIndexed(true);
  }, []);
  const [browseEnabled,setBrowseEnabled] = useState(false);
  const browser=useCatalogueBrowser(browseEnabled,indexed,focusId);
  const indexTree = useMemo(() => (indexed ? buildSpeciesTree(entries,browser.paths) : null),
    [entries,indexed,browser.paths]);
  const leave = () => navigate("/collection");

  useEffect(() => {
    let active = true;
    Promise.all([api.listCollection(), api.listPetCollection()])
      .then(([col, pets]) => {
        if (!active) return;
        const next = mergeTreeEntries(col.entries, pets.entries);
        setBrowseEnabled(Boolean(col.browseCatalogue));
        setEntries((prev) => (sameTreeEntries(prev, next) ? prev : next));
        rememberCollection(userId, {
          entryCount: col.entries.length + pets.entries.length,
          petCount: pets.entries.length,
          kingdomCount: countTreeKingdoms([...col.entries, ...pets.entries]),
          entries: col.entries,
          petEntries: pets.entries,
        });
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : t("collection.loadFailed"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [userId]);

  function up() {
    if (!focusId) {
      leave();
      return;
    }
    const parent = indexTree && resolveTreeNode(indexTree, focusId)?.parent;
    onFocusChange(parent && parent.lvl >= 0 ? parent.id : null);
  }
  useBackClose(up, indexed);

  function onFocusChange(id: string | null) {
    const next = id ? `/collection/tree/${encodeURIComponent(id)}` : "/collection/tree";
    if (id !== focusId) navigate(next, { replace: true });
  }

  function onOpenEntry(entry: TreeCollectible) {
    cardOrigin = { userId, focusId, indexed, entry: { track: entry.track, id: entry.id } };
    const path = entry.track === "pet" ? `/collection/pets/${entry.id}` : `/collection/species/${entry.id}`;
    navigate(path, { state: { from: location.pathname } });
  }

  const view = { focusId, onFocusChange, onOpenEntry };
  const boot = <div className="tree3d-boot">{t("tree3d.growing")}</div>;
  return (
    <div className="page-tree3d">
      {loading && !entries.length ? (
        boot
      ) : indexTree ? (
        <>
          <CollectionTreeIndex tree={indexTree} browser={browser} {...view} />
          <div className="tree-static-controls">
            <button type="button" onClick={up}>
              ← {t("common.back")}
            </button>
            {!unavailable && (
              <button type="button" onClick={() => setIndexed(false)}>
                <FieldIcon name="grid" size={15} />
                {t("tree3d.switch3d")}
              </button>
            )}
          </div>
        </>
      ) : (
        <Suspense fallback={boot}>
          <LivingTree
            {...view}
            userId={userId}
            initialEntry={origin && !origin.indexed && origin.focusId === focusId ? origin.entry : undefined}
            entries={entries}
            browse={browser.paths}
            onLeave={leave}
            onIndex={() => setIndexed(true)}
            onFallback={fallback}
          />
        </Suspense>
      )}
      {error ? (
        <div className="tree-load-error" role="alert">
          {error}
        </div>
      ) : null}
    </div>
  );
}
