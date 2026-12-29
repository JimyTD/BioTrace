import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { setMessageVoice, t } from "@biotrace/messages";
import { measureBox, type MotionBox } from "../../motion";
import { playPhotoLift } from "../../photoLift";
import { PrintStage } from "../../components/clear-print/PrintStage";
import { finish } from "../../components/clear-print/paper";
import { SoundIcon } from "../../components/clear-print/Icons";
import { playFeedback, stopFeedback } from "../../components/clear-print/feedback";
import "../../themes/clear.css";
import "../../styles.css";
import "../../components/ClearRevealStage.css";
import "./studio.css";
import { Viewer } from "./Viewer";
import { Album } from "./Album";
import { Detail } from "./Detail";
import { Collection } from "./Collection";
import { Species } from "./Species";
import { Glyph } from "./common";
import { album, pendingId, type Specimen } from "./data";

setMessageVoice("clear");
const params = new URLSearchParams(location.search);
const pending = album.find(entry => entry.id === pendingId)!;
const base = album.find(entry => entry.id === params.get("item") && entry.id !== pendingId) ?? album[0];
const pages = {
  album: "旅途相册", detail: "照片详情", collection: "图鉴首页", species: "物种卡",
};
type Page = keyof typeof pages;
const destinations = {
  album: "/album", detail: "/detail/" + base.id, collection: "/collection", species: "/species/" + base.id,
};
const initial = (Object.keys(pages) as Page[]).find(key => key === params.get("page")) ?? "album";
const initialPath = destinations[initial];
const history = initial === "detail" ? ["/album", initialPath] :
  initial === "species" ? ["/collection", initialPath] : [initialPath];
const motion = window.matchMedia("(prefers-reduced-motion: reduce)");

function Develop({ reduced, collect }: { reduced: boolean; collect: () => void }) {
  const [phase, setPhase] = useState<"sealed" | "revealing" | "open">("sealed");
  const [sound, setSound] = useState(true);
  const done = useCallback(() => setPhase("open"), []);
  useEffect(() => stopFeedback, []);
  function develop() {
    if (phase !== "sealed") return;
    if (sound) playFeedback(reduced ? undefined : finish[pending.grade].duration * .85);
    setPhase(reduced ? "open" : "revealing");
  }
  return (
    <div className="fa-develop">
      <button className="fa-sound" aria-pressed={sound} aria-label={t("settle.sound")}
        onClick={() => { stopFeedback(); setSound(!sound); }}>
        <SoundIcon enabled={sound}/>
      </button>
      <div className="fa-develop-holder">
        <PrintStage phase={phase} name={pending.name} scientific={pending.scientific} mark={{ when: pending.date, where: pending.place }}
          rarity={pending.grade} photoUrl={pending.photo} develop={develop} onRevealed={done} reduced={reduced}/>
      </div>
      <div className="fa-develop-cta">
        <p role="status">{phase === "sealed" ? t("settle.paperHint") : phase === "revealing" ?
          t("settle.opening") : t(`rarity.${pending.grade}`)}</p>
        <button className="btn" disabled={phase === "revealing"} onClick={phase === "open" ? collect : develop}>
          {phase === "open" ? "收进图鉴" : t("settle.develop")}
        </button>
      </div>
    </div>
  );
}

function Studio() {
  const location = useLocation();
  const navigate = useNavigate();
  const [, route, itemId, visit] = location.pathname.split("/");
  const [collected, setCollected] = useState(false);
  const [wide, setWide] = useState(false);
  const [query, setQuery] = useState("");
  const [zoom, setZoom] = useState(false);
  const [reduced, setReduced] = useState(motion.matches || params.get("motion") === "reduce");
  const [marked, setMarked] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);
  const content = useRef<HTMLElement>(null);
  const lift = useRef<{ from: MotionBox; item: Specimen; opening: boolean } | null>(null);
  const scroll = useRef(new Map<string, number>());
  const entries = useMemo(() => {
    const ready = album.filter(item => item.id !== pendingId);
    return collected ? [pending, ...ready] : ready;
  }, [collected]);
  const selected = entries.find(item => item.id === itemId) ?? base;
  const record = selected.occurrences[Number(visit) || 0] ?? selected.occurrences[0];
  const detail = { ...selected, ...record };
  const isIndex = route === "collection" && itemId === "all";
  const root = route === "album" || (route === "collection" && !isIndex);
  const currentTab = route === "collection" || route === "species" ? "collection" : "album";
  const title = route === "species" ? pages.species : route === "detail" ? pages.detail :
    route === "develop" ? "相纸显影" : isIndex ? "全部收录" : t("app.name");

  useLayoutEffect(() => {
    const surface = content.current!;
    surface.scrollTop = scroll.current.get(location.key) ?? 0;
    if (menu.current) menu.current.open = false;
    const remember = () => scroll.current.set(location.key, surface.scrollTop);
    surface.addEventListener("scroll", remember);
    return () => surface.removeEventListener("scroll", remember);
  }, [location.key]);

  useLayoutEffect(() => {
    const transfer = lift.current;
    lift.current = null;
    if (!transfer || reduced || !content.current) return;
    const image = content.current.querySelector<HTMLImageElement>(transfer.opening
      ? ".fa-detail-photo img" : `img[data-specimen="${transfer.item.id}"]`);
    if (!image) return;
    let stopped = false;
    void playPhotoLift({
      from: transfer.from, to: () => measureBox(image), page: content.current,
      hide: image, photoUrl: transfer.item.photo, duration: transfer.opening ? 330 : 260,
      cancelled: () => stopped,
    });
    return () => { stopped = true; };
  }, [location.key, reduced]);

  const back = useCallback(() => {
    if (!reduced && route === "detail" && location.state?.fromAlbum) {
      const image = content.current?.querySelector<HTMLElement>(".fa-detail-photo img");
      if (image && image.getBoundingClientRect().bottom > 60) {
        lift.current = { from: measureBox(image), item: selected, opening: false };
      }
    }
    navigate(-1);
  }, [route, reduced, selected, location.state, navigate]);

  useEffect(() => {
    const change = () => setReduced(motion.matches || params.get("motion") === "reduce");
    motion.addEventListener("change", change);
    return () => motion.removeEventListener("change", change);
  }, []);

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || zoom) return;
      if (menu.current?.open) menu.current.open = false;
      else if (!root) back();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [root, zoom, back]);

  function collect() {
    setCollected(true);
    setMarked(true);
    try { localStorage.removeItem("bt_demo_field_album_v1"); } catch {}
    navigate("/collection", { replace: true });
  }

  function showSpecies(item: Specimen) {
    navigate("/species/" + item.id);
  }

  function reset() {
    setCollected(false);
    setMarked(false);
    setWide(false);
    setQuery("");
    scroll.current.clear();
    navigate("/album");
  }

  return (
    <div className={`fa-app${reduced ? " fa-reduced" : ""}`}>
      <header className="fa-top">
        {root ? <div className="fa-brand"><span className="fa-snail"/>{title}</div> :
          <><button className="fa-back" onClick={back} aria-label="返回"><Glyph name="back" /></button><strong>{title}</strong></>}
        <details ref={menu} className="fa-review" onBlur={event => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
        }}>
          <summary>预览<Glyph name="down" size={15}/></summary>
          <div>
            <small>随行影集 · 本地样片</small>
            {(Object.keys(pages) as Page[]).map(key =>
              <button key={key} onClick={() => navigate(destinations[key])}>
                {pages[key]}{route === key && !isIndex && <Glyph name="check" size={16}/>}
              </button>)}
            <button onClick={reset}><span>重置显影</span><Glyph name="reset" size={16}/></button>
          </div>
        </details>
      </header>
      <main ref={content} className="fa-pages" onPointerDown={() => { if (menu.current) menu.current.open = false; }}>
        <div key={location.key} className="fa-scene">
          {route === "album" && <Album collected={collected} wide={wide} setWide={setWide}
            open={(item, node) => {
              if (item.id === pendingId && !collected) {
                navigate("/develop");
                return;
              }
              const image = node.querySelector("img");
              if (image && !reduced) lift.current = { from: measureBox(image), item, opening: true };
              navigate("/detail/" + item.id, { state: { fromAlbum: true } });
            }}/>}
          {route === "develop" && <Develop reduced={reduced} collect={collect} />}
          {route === "detail" && <Detail item={detail} zoom={() => setZoom(true)} showSpecies={() => showSpecies(selected)}/>}
          {route === "collection" && <>
            {marked && !isIndex && <button className="fa-saved" onClick={() => { setMarked(false); showSpecies(pending); }}>
              <Glyph name="check" size={17}/>{pending.name}已收录 <span>查看物种卡 <Glyph name="next" size={14}/></span>
            </button>}
            <Collection entries={entries} all={isIndex} reduced={reduced} showSpecies={showSpecies}
              query={query} setQuery={setQuery}/>
          </>}
          {route === "species" && <Species item={selected} reduced={reduced} zoom={() => setZoom(true)}
            showDetail={index => navigate(`/detail/${selected.id}/${index}`)}/>}
        </div>
      </main>
      <nav className="fa-nav" aria-label="演示页面">
        {(["album","collection"] as const).map(key =>
          <button key={key} aria-current={currentTab === key ? "page" : undefined} onClick={() => {
            setMarked(false);
            navigate(destinations[key]);
          }}>
            <Glyph name={key}/>{key === "album" ? "相册" : "图鉴"}
          </button>)}
      </nav>
      {zoom && <Viewer item={route === "detail" ? detail : selected} close={() => setZoom(false)} />}
    </div>
  );
}

const root = createRoot(document.getElementById("root")!);
root.render(<MemoryRouter initialEntries={history}><Studio /></MemoryRouter>);
if (import.meta.hot) import.meta.hot.dispose(() => root.unmount());
