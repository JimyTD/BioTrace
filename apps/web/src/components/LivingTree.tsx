import { t } from "@biotrace/messages";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useBackClose } from "../androidBack";
import { api, type CatalogNode } from "../api";
import { taxonDisplay } from "../taxonDisplay";
import { prefersReducedMotion } from "../motion";
import {
  buildSpeciesTree,
  chainOf,
  collectEntries,
  collectionSummary,
  isDomestic,
  labelOf,
  rankLabel,
  recordName as name,
  resolveTreeNode,
  type TreeNode,
  type TreeCollectibleInput,
  type TreeCollectible,
} from "../tree/treeModel";
import { kvis } from "../tree/geom";
import { lineage } from "../tree/living/lineage";
import { children, countOf, treeSession } from "../tree/living/model";
import { createAtlas } from "../tree/living/atlas";
import { createViewer, type TreeViewer } from "../tree/living/viewer";
import { PhotoViewer } from "./PhotoViewer";
import { FieldIcon } from "./FieldIcon";
import "./SpeciesTree3D.css";
import "./LivingTree.css";
import "./TreeViews.css";
import "../themes/living-tree.css";

type Props = {
  userId?: string;
  entries: TreeCollectibleInput[];
  browse?: CatalogNode[][];
  initialEntry?: Pick<TreeCollectible, "track" | "id">;
  focusId: string | null;
  onFocusChange: (id: string | null) => void;
  onOpenEntry?: (item: TreeCollectible) => void;
  onLeave?: () => void;
  onFallback: () => void;
  onIndex?: () => void;
};
type Sheet = "index" | "records" | null;
type Arrival = { node: TreeNode; entry?: TreeCollectible };
const styleOf = (n: TreeNode) => (n.lvl < 0 ? undefined : ({ "--leaf": lineage(n).swatch } as CSSProperties));
const rank = (n: TreeNode) => rankLabel(n.rank);
const description = (n: TreeNode) =>
  labelOf(n) === n.la ? rank(n) : n.hasCatalog && n.parent ? `${n.la} · ${rank(n)}` : n.la;
const cardTitle = (item: TreeCollectible) => t(item.track === "pet" ? "detail.petCard" : "detail.speciesCard");

type Mode = "painting" | "atlas";
function TreeSwitch({ mode, choose }: { mode: Mode; choose: (view: Mode) => void }) {
  return (
    <div className="lt-switch" role="group" aria-label={t("tree3d.view")}>
      {(["painting", "atlas"] as const).map((view) => {
        const label = t(view === "painting" ? "tree3d.painting" : "tree3d.atlas");
        return (
          <button
            key={view}
            aria-pressed={mode === view}
            aria-label={label}
            title={label}
            onClick={() => choose(view)}
          >
            <svg viewBox="0 0 28 28" aria-hidden="true">
              {view === "painting" ? (
                <>
                  <path
                    fill="currentColor"
                    stroke="none"
                    d="M5 16.3C.4 14 2.4 8.5 5.9 8.3 6.1 5.6 8.4 4.4 10.4 5 12 1.2 17.6 1.5 18.5 5.4 21.3 4.6 23.1 6.7 22.7 9.1 27.6 11.4 25.1 17 21.4 17.2 19.9 18.6 17.6 18.5 15.7 17.3L20.5 11.2 15 15.2 14.2 7.2 13 14.8 7.3 10.4 12 17C9.1 19 6.4 18.2 5 16.3Z"
                  />
                  <path d="M14 14v8m-4 2 4-2 4 2" strokeWidth="2" />
                </>
              ) : (
                <>
                  <path d="M14 4v18m-4 2 4-2 4 2M5 10l9 8 9-8M8 6l6 6 6-6M4 15l10 4 10-4" strokeWidth="1.25" />
                  <g fill="currentColor" stroke="none">
                    {[
                      [14, 4],
                      [8, 6],
                      [20, 6],
                      [5, 10],
                      [23, 10],
                      [4, 15],
                      [24, 15],
                      [14, 12],
                      [14, 19],
                      [9, 16],
                      [19, 16],
                    ].map(([x, y]) => (
                      <circle key={x + "-" + y} cx={x} cy={y} r={y === 4 ? 2 : 1.65} />
                    ))}
                  </g>
                </>
              )}
            </svg>
          </button>
        );
      })}
    </div>
  );
}

function TourCaption({ node }: { node: TreeNode }) {
  return (
    <div className="lt-subtitle" aria-live="polite">
      <div key={node.id}>
        <strong>{labelOf(node)}</strong>
        <i>{description(node)}</i>
      </div>
      <span>
        {chainOf(node).map((n) => (
          <b key={n.id} style={styleOf(n)} />
        ))}
      </span>
    </div>
  );
}

function PhotoOrigin({ id }: { id: string }) {
  const [line, setLine] = useState("");
  useEffect(() => {
    let live = true;
    api
      .getObservation(id)
      .then(({ observation }) => {
        const date = observation.capturedAt ? new Date(observation.capturedAt) : null;
        if (live)
          setLine(
            [
              date && Number.isFinite(+date)
                ? date.toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric" })
                : null,
              observation.locationLabel,
            ]
              .filter(Boolean)
              .join(" · "),
          );
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [id]);
  return line ? <small className="lt-photo-origin">{line}</small> : null;
}

function Path({ node, go }: { node: TreeNode; go: (n: TreeNode | null) => void }) {
  return (
    <nav className="lt-path" aria-label={t("detail.taxonomy")}>
      <button onClick={() => go(null)}>{t("tree3d.crumbRoot")}</button>
      {chainOf(node).map((n) => (
        <button key={n.id} onClick={() => go(n)}>
          {labelOf(n)}
        </button>
      ))}
    </nav>
  );
}

function Records({ node, open }: { node: TreeNode; open: (e: TreeCollectible) => void }) {
  const rows = collectEntries(node);
  return (
    <>
      {rows.length < node.got && <p>{t("tree3d.sheetCap", { shown: rows.length })}</p>}
      <div className="lt-records">
        {rows.map((item) => {
          const display = taxonDisplay(item);
          return (
            <button key={item.track + item.id} onClick={() => open(item)}>
              {item.coverDisplayUrl && (
                <img
                  src={item.coverDisplayUrl}
                  alt=""
                  loading="lazy"
                  onError={(e) => {
                    e.currentTarget.hidden = true;
                  }}
                />
              )}
              <span>{display.title ?? t("tree3d.unnamed")}</span>
              {isDomestic(item) && <small>{t("listTag.domesticated")}</small>}
              {display.commonName && display.scientificName && <i>{display.scientificName}</i>}
            </button>
          );
        })}
      </div>
    </>
  );
}

function BranchCard({ node, open }: { node: TreeNode; open: () => void }) {
  const title = labelOf(node);
  const latin = title !== node.la ? node.la : "";
  const groups = countOf(node);
  const detail = node.hasCatalog && groups ? `${rank(node)} · ${groups}` : groups || rank(node);
  const status = node.got
    ? t("tree3d.statGot", { count: node.got })
    : t(kvis(node.kingdom).dead ? "tree3d.notCollectible" : "tree3d.noFootprint");
  return (
    <button className="lt-branch-card" onClick={open} style={styleOf(node)} aria-live="polite">
      <span className="lt-specimen">
        <svg viewBox="0 0 60 60" aria-hidden="true">
          <path d="M12 54Q28 34 40 14M22 41L18 24M29 32L46 26M34 24L31 13M17 47L32 44" />
          <path
            d="M36 20Q36 8 51 5Q49 18 36 20M30 32Q36 20 53 24Q43 34 30 32M21 39Q10 35 15 17Q23 25 21 39M17 47Q28 38 43 44Q31 52 17 47M33 23Q24 15 29 6Q35 12 33 23"
            fill="currentColor"
            stroke="none"
          />
        </svg>
        {node.coverUrl && (
          <img
            key={node.coverUrl}
            src={node.coverUrl}
            alt=""
            draggable={false}
            onError={(e) => {
              e.currentTarget.hidden = true;
            }}
          />
        )}
      </span>
      <span className="lt-branch-copy">
        <span>
          <strong className={title.length > 8 ? "long" : undefined}>{title}</strong>
          {latin && <i lang="la">{latin}</i>}
        </span>
        <span>
          <span>{detail}</span>
          <span className={node.got ? "lt-collected" : undefined}>{status}</span>
        </span>
      </span>
      <FieldIcon name="next" size={20} />
    </button>
  );
}

function Encounter({
  node,
  entry,
  close,
  go,
  open,
}: {
  node: TreeNode;
  entry?: TreeCollectible;
  close: () => void;
  go: (n: TreeNode | null) => void;
  open: Props["onOpenEntry"];
}) {
  // A cache refresh may replace the node without unmounting this view.
  // Keep the chosen track, but always read its current photo and caption.
  const [selection, setSelection] = useState<Pick<TreeCollectible, "track" | "id">>();
  const item = node.own.find((e) => e.track === selection?.track && e.id === selection.id) ?? entry ?? node.own[0];
  const [failedSrc, setFailedSrc] = useState<string>();
  const [large, setLarge] = useState(false);
  const src = item?.coverDisplayUrl;
  const broken = !!src && failedSrc === src;
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    back.current?.focus({ preventScroll: true });
  }, []);
  const trail = <Path node={node.parent ?? node} go={go} />;
  const tracks = node.own.length > 1 && (
    <div className="lt-tracks">
      {node.own.map((e) => (
        <button
          key={e.track + e.id}
          aria-pressed={item === e}
          onClick={() => {
            setSelection({ track: e.track, id: e.id });
            setFailedSrc(undefined);
          }}
        >
          {name(e)}
          {isDomestic(e) && <small>{t("listTag.domesticated")}</small>}
        </button>
      ))}
    </div>
  );
  if (!src || broken)
    return (
      <div role="dialog" aria-label={labelOf(node)} className="lt-info">
        <button ref={back} className="lt-circle" onClick={close} aria-label={t("common.close")}>
          <FieldIcon name="close" />
        </button>
        <h2>{item ? name(item) : labelOf(node)}</h2>
        <i>
          {rank(node)} · {node.la}
        </i>
        {trail}
        {tracks}
        {broken && <p>{t("common.loadFailed")}</p>}
        {item && open && (
          <button className="lt-action" onClick={() => open(item)}>
            {cardTitle(item)} <FieldIcon name="next" />
          </button>
        )}
        {!item && <p>{kvis(node.kingdom).dead ? t("tree3d.notCollectibleHint") : t("tree3d.noFurtherRank")}</p>}
      </div>
    );
  return (
    <div
      role="dialog"
      aria-label={name(item)}
      className="lt-memory"
      style={styleOf(node)}
      onClick={(e) => {
        if (e.currentTarget === e.target) close();
      }}
    >
      <button ref={back} className="lt-circle" aria-label={t("common.back")} onClick={close}>
        <svg viewBox="0 0 24 24">
          <path d="M15 5l-7 7 7 7" />
        </svg>
      </button>
      <section className="lt-print">
        <button onClick={() => setLarge(true)} aria-label={t("detail.zoom")}>
          <img alt={name(item)} src={src} onError={() => setFailedSrc(src)} />
        </button>
        <div className="lt-caption">
          <div>
            <h2>{name(item)}</h2>
            <i lang="la">{node.la}</i>
            {item.coverObservationId && <PhotoOrigin key={item.coverObservationId} id={item.coverObservationId} />}
          </div>
          <span>
            {rank(node)}
            {isDomestic(item) && <> · {t("listTag.domesticated")}</>}
          </span>
        </div>
      </section>
      {tracks}
      {open && (
        <button className="lt-action" onClick={() => open(item)}>
          {cardTitle(item)} <FieldIcon name="next" size={16} />
        </button>
      )}
      {trail}
      {large && <PhotoViewer name={name(item)} src={src} close={() => setLarge(false)} />}
    </div>
  );
}

export default function LivingTree(props: Props) {
  const tree = useMemo(() => buildSpeciesTree(props.entries,props.browse), [props.entries,props.browse]);
  const focusId = useMemo(() => props.focusId ? resolveTreeNode(tree, props.focusId)?.id ?? null : null,
    [tree, props.focusId]);
  const session = useMemo(() => treeSession(tree), [tree]);
  const storageKey = "bt_tree_view_v1:" + (props.userId ?? "demo");
  const [mode, setMode] = useState<Mode>(() => {
    try {
      return localStorage.getItem(storageKey) === "atlas" ? "atlas" : "painting";
    } catch {
      return "painting";
    }
  });
  const [notice, setNotice] = useState<Mode | null>(null);
  const [subtitle, setSubtitle] = useState<TreeNode | null>(null);
  const snapshot = useRef<HTMLCanvasElement>(null);
  const switching = useRef<{ selection: TreeNode | null } | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const owners = useMemo(() => {
    const map = new Map<TreeCollectible, TreeNode>();
    for (const n of tree.byId.values()) for (const item of n.own) map.set(item, n);
    return map;
  }, [tree]);
  const viewer = useRef<TreeViewer | null>(null);
  const refs = useRef(props);
  refs.current = { ...props, focusId };
  const [quiet, setQuiet] = useState(false);
  const [preview, setPreview] = useState<TreeNode | null>(null);
  const [arrival, setArrival] = useState<Arrival | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [focus, setFocus] = useState(tree.root);
  const [reduced, setReduced] = useState(prefersReducedMotion);
  const [busy, setBusy] = useState(true);
  function choose(view: Mode) {
    const v = viewer.current,
      source = host.current?.querySelector("canvas"),
      out = snapshot.current;
    if (
      view === mode ||
      !v ||
      switching.current ||
      !source ||
      !out ||
      host.current?.classList.contains("in-flight")
    )
      return;
    if (!reduced) {
      v.redraw();
      out.getAnimations().forEach((a) => a.cancel());
      out.width = source.width;
      out.height = source.height;
      out.getContext("2d")?.drawImage(source, 0, 0);
      out.style.opacity = "1";
    }
    switching.current = { selection: preview };
    setMode(view);
  }
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 1400);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    const swap = switching.current;
    if (!swap) {
      setBusy(true);
      setPreview(null);
    }
    setSubtitle(null);
    setArrival(null);
    setSheet(null);
    setQuiet(false);
    const notify = (node: TreeNode) => {
      const id = node === tree.root ? null : node.id;
      if (id !== refs.current.focusId) refs.current.onFocusChange(id);
    };
    // Defer the expensive context allocation past StrictMode's trial mount.
    const frame = requestAnimationFrame(() => {
      try {
        host.current!.classList.remove("in-flight");
        const create = mode === "atlas" ? createAtlas : createViewer;
        viewer.current = create(
          host.current!,
          tree,
          refs.current.focusId,
          reduced,
          {
            focus(node) {
              setFocus(node);
              setArrival(null);
              notify(node);
            },
            arrival(node, entry) {
              setFocus(node.ch.length ? node : (node.parent ?? tree.root));
              setArrival({ node, entry });
              notify(node);
            },
            preview: setPreview,
            subtitle: setSubtitle,
            quiet: setQuiet,
            leave() {
              refs.current.onLeave?.();
            },
            failure() {
              refs.current.onFallback();
            },
          },
          session,
          swap ? undefined : refs.current.initialEntry,
          swap?.selection,
        );
        const active = viewer.current.active() ?? tree.root;
        setFocus(active.ch.length ? active : (active.parent ?? tree.root));
        setBusy(false);
        if (swap) {
          switching.current = null;
          try {
            localStorage.setItem(storageKey, mode);
          } catch {
            /* Session-only in private storage. */
          }
          setNotice(mode);
          const out = snapshot.current;
          if (out) {
            out.style.opacity = "0";
            if (!reduced) {
              const fade = out.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 460, easing: "ease-in-out" });
              fade.onfinish = () => {
                out.width = out.height = 1;
              };
            }
          }
        }
      } catch (error) {
        console.error(error);
        refs.current.onFallback();
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      viewer.current?.dispose();
      viewer.current = null;
    };
  }, [tree, reduced, session, mode, storageKey]);
  useEffect(() => {
    const v = viewer.current;
    const target = focusId ? (tree.byId.get(focusId) ?? tree.root) : tree.root;
    if (v && v.active() !== target) {
      setSheet(null);
      v.seek(focusId);
    }
  }, [tree, focusId]);
  useEffect(() => viewer.current?.pause(!!sheet), [sheet]);
  const back = () => {
    if (sheet) setSheet(null);
    else viewer.current?.back();
  };
  useBackClose(back);
  const go = (node: TreeNode | null) => {
    setSheet(null);
    viewer.current?.seek(node?.id ?? null);
  };
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (document.querySelector(".photo-viewer[open]")) return;
      if (e.key === "Escape") {
        e.preventDefault();
        back();
        return;
      }
      if (sheet || arrival || e.target instanceof HTMLButtonElement) return;
      if (e.key === "Enter" && preview) {
        e.preventDefault();
        viewer.current?.openPreview();
        return;
      }
      if (e.key === " ") {
        e.preventDefault();
        viewer.current?.watch();
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") viewer.current?.step(e.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });
  const showRecord = (item: TreeCollectible) => {
    const owner = owners.get(item);
    if (!owner) {
      props.onOpenEntry?.(item);
      return;
    }
    setSheet(null);
    viewer.current?.seek(owner.id, item);
  };
  const inRoot = focus === tree.root;
  const covered = !!arrival || !!sheet;
  return (
    <div
      className={
        "living-tree" +
        (mode === "atlas" ? " lt-atlas" : " lt-painting") +
        (inRoot ? " lt-root" : "") +
        (quiet ? " lt-quiet" : "") +
        (covered ? " lt-covered" : "") +
        (preview ? " lt-preview" : "")
      }
      onPointerDownCapture={
        quiet && subtitle
          ? (e) => {
              e.stopPropagation();
              viewer.current?.back();
            }
          : undefined
      }
    >
      <div className="lt-stage" ref={host} inert={covered} />
      <canvas ref={snapshot} className="lt-snapshot" width={1} height={1} aria-hidden="true" />
      {quiet && subtitle && <TourCaption node={subtitle} />}
      {notice && !covered && !quiet && (
        <div key={notice} role="status" className="lt-notice">
          {t(notice === "atlas" ? "tree3d.atlas" : "tree3d.painting")}
        </div>
      )}
      {busy && <div className="tree3d-boot">{t("tree3d.growing")}</div>}
      <header className="lt-header" inert={covered}>
        {(!inRoot || props.onLeave) && (
          <button className="lt-circle" aria-label={t("common.back")} onClick={back}>
            <svg viewBox="0 0 24 24">
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
        )}
        <section>
          <h1 className={labelOf(focus).length > 6 ? "long" : labelOf(focus).length >= 5 ? "compact" : ""}>
            {labelOf(focus)}
          </h1>
          <div>
            <i>{description(focus)}</i>
            <b>{countOf(focus)}</b>
          </div>
        </section>
        <TreeSwitch mode={mode} choose={choose} />
        {!reduced && (
          <button className="lt-icon" aria-label={t("tree3d.tour")} onClick={() => viewer.current?.play()}>
            <svg viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="9.5" />
              <path d="M10 8l6 4-6 4Z" fill="currentColor" />
            </svg>
          </button>
        )}
        <button className="lt-icon" aria-label={t("tree3d.watch")} onClick={() => viewer.current?.watch()}>
          <svg viewBox="0 0 24 24">
            <path d="M2 12Q12 -2 22 12Q12 26 2 12Z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </button>
        <button
          className="lt-index"
          aria-label={t("tree3d.index")}
          title={t("tree3d.index")}
          onClick={() => setSheet("index")}
        >
          <svg viewBox="0 0 24 24">
            <path d="M8 5h13M8 12h13M8 19h13M3 5h.2M3 12h.2M3 19h.2" />
          </svg>
          <span>{t("tree3d.index")}</span>
        </button>
      </header>
      <footer className="lt-footer" inert={covered || !!preview}>
        {focus.got > 0 ? (
          <button onClick={() => setSheet("records")}>
            {t("tree3d.statGot", { count: focus.got })}
            <FieldIcon name="next" size={15} />
          </button>
        ) : (
          <small>
            {kvis(focus.kingdom).dead ? t("tree3d.notCollectibleHint") : !inRoot ? t("tree3d.noFootprint") : null}
          </small>
        )}
        {!inRoot && (
          <div>
            {chainOf(focus).map((n) => (
              <button
                key={n.id}
                style={styleOf(n)}
                aria-label={labelOf(n)}
                title={labelOf(n)}
                onClick={() => (n === focus ? setSheet("index") : go(n))}
              />
            ))}
          </div>
        )}
        {!inRoot && <button onClick={() => go(null)}>{t("tree3d.crumbRoot")}</button>}
        {tree.root.got > 0 && (
          <button
            className="lt-shuffle"
            aria-label={t("tree3d.shuffle")}
            title={t("tree3d.shuffle")}
            onClick={() => viewer.current?.shuffle()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <g transform="rotate(12 12 12)">
                <rect x="3" y="3" width="18" height="18" rx="4" />
                <g fill="currentColor" stroke="none">
                  <circle cx="8" cy="8" r="1.3" />
                  <circle cx="16" cy="8" r="1.3" />
                  <circle cx="12" cy="12" r="1.3" />
                  <circle cx="8" cy="16" r="1.3" />
                  <circle cx="16" cy="16" r="1.3" />
                </g>
              </g>
            </svg>
          </button>
        )}
      </footer>
      {preview && !covered && !quiet && (
        <BranchCard key={preview.id} node={preview} open={() => viewer.current?.openPreview()} />
      )}
      {sheet && (
        <section
          className="lt-sheet"
          role="dialog"
          aria-label={t(sheet === "index" ? "tree3d.index" : "tree3d.viewCollection")}
        >
          <button className="lt-circle" autoFocus aria-label={t("common.close")} onClick={back}>
            <FieldIcon name="close" />
          </button>
          <h2>{labelOf(focus)}</h2>
          <i>
            {focus.la} · {sheet === "index" ? countOf(focus) : t("tree3d.sheetSum", { count: focus.got })}
            {focus.hasCatalog && <> · {collectionSummary(focus)}</>}
          </i>
          {!inRoot && <Path node={focus} go={go} />}
          {sheet === "records" ? (
            <Records node={focus} open={showRecord} />
          ) : (
            <>
              <div className="lt-options">
                {focus.got > 0 && (
                  <button onClick={() => setSheet("records")}>
                    {t("tree3d.viewCollection")} · {t("tree3d.gotCount", { count: focus.got })}
                  </button>
                )}
                {props.onIndex && <button onClick={props.onIndex}>{t("tree3d.static")}</button>}
              </div>
              <div className="lt-list">
                {children(focus).map((n) => (
                  <button
                    key={n.id}
                    style={styleOf(n)}
                    onClick={() => {
                      setSheet(null);
                      viewer.current?.locate(n);
                    }}
                  >
                    <span>
                      {labelOf(n)}
                      <i>
                        {n.got > 0 && <em>{t("tree3d.gotCount", { count: n.got })} · </em>}
                        {description(n)}
                      </i>
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}
        </section>
      )}
      {arrival && <Encounter key={arrival.node.id} {...arrival} go={go} open={props.onOpenEntry} close={back} />}
    </div>
  );
}
