import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { setMessageVoice, t } from "@biotrace/messages";
import { captureCoverBox, clearOpenBookHandoff, setOpenBookHandoff } from "../../openBookHandoff";
import { measureBox, type MotionBox } from "../../motion";
import { playPhotoLift } from "../../photoLift";
import { FieldShelf } from "../../components/journey/FieldShelf";
import "../../themes/clear.css";
import "../../styles.css";
import "../../components/ClearRevealStage.css";
import "../../components/journey/shelf.css";
import "../field-album/studio.css";
import { Glyph } from "../field-album/common";
import type { Specimen } from "../field-album/data";
import { Viewer } from "../field-album/Viewer";
import { Species } from "../field-album/Species";
import { Welcome } from "./Welcome";
import { Account, type AccountProps } from "./Account";
import { Atlas } from "./Atlas";
import { Library, Catalog, type Filters } from "./Library";
import { Album, Manage } from "./Trips";
import { Observation } from "./Observation";
import { Pets } from "./Pets";
import { Review } from "./Review";
import { SymbolIcon } from "./ui";
import { isPet, type FieldPhoto } from "./model";
import { useSession, reelKey, type Scene } from "./session";
import "./tour.css";

setMessageVoice("clear");
const Tree = lazy(() => import("./Tree").then(module => ({ default: module.Tree })));
const params = new URLSearchParams(window.location.search);
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const jumpPoints: Record<string,string> = {
  login: "/login", register: "/register", intro: "/intro", download: "/download",
  trips: "/", album: "/trips/forest", manage: "/manage/forest", map: "/map", pin: "/pin/red",
  collection: "/collection", all: "/collection/all", species: "/species/dragonfly", pets: "/pets",
  pet: "/pets/cat", tree: "/tree", me: "/me", appearance: "/me/appearance",
  reveal: "/photo/wings", detail: "/photo/red", keepsake: "/photo/trail",
  profile: "/me/profile", security: "/me/security", identify: "/me/identify", about: "/me/about",
  offline: "/offline", update: "/update",
};
const titles: Record<string,string> = {
  trips: "旅途相册", manage: "管理旅途", pin: "标注位置", photo: "照片详情", map: "地图",
  "collection/all": "全部收录", species: "物种卡", pets: "宠物", tree: "物种树",
  "me/profile": "编辑资料", "me/security": "账号安全", "me/identify": "识图高级设置",
  "me/appearance": "外观", "me/about": "关于",
  offline: "加载预览", update: "版本更新",
};
const tabs = [
  ["旅途","/", <Glyph name="album"/>], ["地图","/map", <SymbolIcon name="map"/>],
  ["图鉴","/collection", <Glyph name="collection"/>], ["我的","/me", <SymbolIcon name="profile"/>],
] as const;

function Tour({ scene, restart }: { scene: Scene; restart: (scene: Scene, path: string) => void }) {
  const session = useSession(scene);
  const location = useLocation();
  const navigate = useNavigate();
  const path = location.pathname;
  const screen = path.slice(1);
  const [route, id] = screen.split("/");
  const welcome = ["login","register","intro","download"].includes(route);
  const shelf = route === "" || route === "trips";
  const trip = session.trips.find(item => item.id === id);
  const photo = session.photos.find(item => item.uid === id);
  const entry = session.entries.find(item => item.id === id);
  const [reduced, setReduced] = useState(motion.matches || params.get("motion") === "reduce");
  const [zoom, setZoom] = useState<Specimen | null>(null);
  const [message, setMessage] = useState("");
  const [filters, setFilters] = useState<Filters>({ query: "", grade: "", sort: "最近" });
  const closeBook = useRef<(() => void) | null>(null);
  const content = useRef<HTMLElement>(null);
  const scroll = useRef(new Map<string, number>());
  const lift = useRef<{ photo: FieldPhoto; from: MotionBox; opening: boolean } | null>(null);
  const root = ["/","/map","/collection","/me"].includes(path);
  const tab = route === "me" ? 3 : ["collection","pets","tree","species"].includes(route) ? 2 :
    route === "map" || route === "pin" ? 1 : route === "photo" ? (location.state?.fromTab ?? 0) : 0;
  const title = route === "photo" && photo?.status === "pending" ? "相纸显影" :
    route === "pets" && id ? "宠物卡" : titles[screen] ?? titles[route];

  useEffect(() => {
    const change = () => setReduced(motion.matches);
    motion.addEventListener("change", change);
    return () => motion.removeEventListener("change", change);
  }, []);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 2300);
    return () => window.clearTimeout(timer);
  }, [message]);

  function go(next: string, replace = false) {
    if (path === "/collection") session.setFresh(undefined);
    if (next === path) {
      content.current?.scrollTo(0,0);
      return;
    }
    navigate(next, { replace, state: { from: path, fromTab: tab } });
  }

  const back = useCallback(() => {
    if (route === "trips" && closeBook.current && !location.state?.from?.startsWith("/map")) {
      closeBook.current();
      return;
    }
    if (route === "photo" && photo && location.state?.from?.startsWith("/trips/") && !reduced) {
      const image = content.current?.querySelector<HTMLImageElement>(".fa-detail-photo img");
      if (image && image.getBoundingClientRect().bottom > 60) lift.current = { photo, from: measureBox(image), opening: false };
    }
    if (location.key === "default") navigate("/", { replace: true });
    else navigate(-1);
  }, [route, photo, location, reduced, navigate]);
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && !welcome && !root && !document.querySelector("dialog[open]")) back();
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [welcome, root, back]);

  useLayoutEffect(() => {
    const surface = content.current?.querySelector<HTMLElement>(".trip-book-pages") ?? content.current;
    if (!surface) return;
    surface.scrollTop = scroll.current.get(location.key) ?? 0;
    const remember = () => scroll.current.set(location.key, surface.scrollTop);
    surface.addEventListener("scroll", remember);
    return () => surface.removeEventListener("scroll", remember);
  }, [location.key]);
  useLayoutEffect(() => {
    const action = lift.current;
    lift.current = null;
    if (!action || reduced || !content.current) return;
    const target = content.current.querySelector<HTMLElement>(action.opening ? ".fa-detail-photo img" : `img[data-uid="${action.photo.uid}"]`);
    if (!target) return;
    let cancelled = false;
    void playPhotoLift({ photoUrl: action.photo.photo, from: action.from, to: () => measureBox(target),
      page: content.current, hide: target, duration: action.opening ? 330 : 260, cancelled: () => cancelled });
    return () => { cancelled = true; };
  }, [location.key, reduced]);

  function viewPhoto(item: FieldPhoto, button?: HTMLButtonElement) {
    const image = button?.querySelector("img");
    if (!reduced && image && item.status === "collected") lift.current = { photo: item, from: measureBox(image), opening: true };
    go("/photo/" + item.uid);
  }
  function card(itemId: string) {
    const selected = session.entries.find(item => item.id === itemId);
    if (selected) go((isPet(selected) ? "/pets/" : "/species/") + itemId);
  }
  const account: AccountProps = {
    screen, profile: session.profile, update: changes => session.setProfile(old => ({ ...old, ...changes })),
    enter: next => go(next, welcome || next === "/login"),
  };

  const review = <Review session={session} reduced={reduced} toggle={() => setReduced(!reduced)}
    jump={next => go(next, welcome)} restart={restart} />;
  let page: ReactNode = <div className="ft-blank"><p>这条演示记录已移除。</p>
    <button className="btn" onClick={() => go("/")}>回到书架</button></div>;

  if (welcome) page = <Welcome {...account} />;
  else if (shelf && (!id || trip)) {
    page = <FieldShelf trips={session.trips} initialId={trip?.id ?? session.pinned ?? session.last}
      pinnedId={session.pinned} activeTripId={trip?.id} loading={false} error={null}
      onSelect={session.setLast} add={session.addBook}
      sampleHint={<p className="ft-note">演示共享码 <strong>DEMO26</strong></p>}
      onOpen={(item, cover) => {
        if (reduced) clearOpenBookHandoff();
        else setOpenBookHandoff({ tripId: item.id, coverUrl: item.coverDisplayUrl ?? null, source: captureCoverBox(cover) });
        session.setLast(item.id);
        go("/trips/" + item.id);
      }}>
      {trip && <Album session={session} trip={trip} close={closeBook} manage={() => go("/manage/" + trip.id)} open={viewPhoto}/>}
    </FieldShelf>;
  } else if (route === "manage" && trip) {
    page = <Manage trip={trip} session={session} home={() => go("/", true)} notify={setMessage} />;
  } else if (route === "photo" && photo) {
    page = <Observation item={photo} session={session} reduced={reduced} zoom={() => setZoom(photo)}
      go={go} replace={next => go(next, true)} />;
  } else if (route === "map" || (route === "pin" && photo)) {
    page = <Atlas photos={session.photos} focusId={id} editing={route === "pin"}
      openPhoto={item => viewPhoto(item)} openTrip={tripId => go("/trips/" + tripId)}
      save={(uid, lat, lng, place) => {
        session.patchPhoto(uid, { lat, lng, place });
        setMessage("演示位置已更新");
        if (location.state?.from) back();
        else go("/photo/" + uid, true);
      }} cancel={back}/>;
  } else if (screen === "collection") {
    page = <Library session={session} reduced={reduced} go={go} open={card}/>;
  } else if (screen === "collection/all") {
    page = <Catalog entries={session.entries} open={card} filters={filters} change={setFilters}/>;
  } else if (route === "species" && entry) {
    page = <Species item={entry} showDetail={index => viewPhoto(entry.occurrences[index])} zoom={() => setZoom(entry)} reduced={reduced}/>;
  } else if (route === "pets") {
    page = <Pets entries={session.pets} activeId={id} openPet={card} zoom={setZoom}
      openPhoto={(petId,index) => {
        const visit = session.pets.find(item => item.id === petId)?.occurrences[index];
        if (visit) viewPhoto(visit);
      }} />;
  } else if (route === "tree") {
    page = <Suspense fallback={<div className="ft-blank" role="status">正在展开物种树…</div>}>
      <Tree key={String(reduced)} entries={session.entries} openSpecies={card} openPets={() => go("/pets")}/>
    </Suspense>;
  } else if (route === "me") {
    page = <Account {...account}/>;
  } else if (route === "offline") {
    page = <Retry />;
  } else if (route === "update") {
    page = <div className="ft-blank ft-update">
      <img src="/brand/icon-tile-framed.svg" alt="" width="80" height="80"/>
      <h2>需要更新 BioTrace</h2>
      <p>安装新版本后可继续使用。<br/>此处仅预览提示，不会安装应用。</p>
      <button className="btn" onClick={() => go("/download")}>查看新版</button>
    </div>;
  }

  return (
    <div className={`fa-app ft-app${welcome ? " ft-start" : ""}${reduced ? " fa-reduced" : ""}`}>
      {welcome ? review : <header className="fa-top">
        {root ? <div className="fa-brand"><span className="fa-snail" />{t("app.name")}</div> :
          <><button type="button" className="fa-back" aria-label="返回" onClick={back}><Glyph name="back"/></button><strong>{title}</strong></>}
        {review}
      </header>}
      <main ref={content} className={`fa-pages content ft-main${shelf ? " ft-shelf" : ""}`}>
        {shelf ? page : <div className="fa-scene" key={location.key}>{page}</div>}
      </main>
      {!welcome && <nav className="ft-tabs" aria-label="主导航">
        {tabs.map(([label, to, icon], index) => (
          <button key={to} aria-current={index === tab ? "page" : undefined} onClick={() => go(to)}>
            {icon}<span>{label}</span>
          </button>
        ))}
      </nav>}
      {message && <div role="status" className="ft-toast">{message}</div>}
      {zoom && <Viewer item={zoom} close={() => setZoom(null)}/>}
    </div>
  );
}

function Retry() {
  const navigate = useNavigate();
  const [phase, setPhase] = useState<"loading" | "error" | "retry">("loading");
  useEffect(() => {
    if (phase === "error") return;
    const timer = window.setTimeout(() => {
      if (phase === "loading") setPhase("error");
      else navigate("/", { replace: true });
    }, phase === "loading" ? 1400 : 750);
    return () => window.clearTimeout(timer);
  }, [phase, navigate]);
  return <div className="ft-blank ft-network" role="status">
    {phase === "error" ?
      <><span className="fa-snail"/><h2>暂时无法载入旅途</h2>
        <p>正在模拟网络中断。<br/>点重试，回到你的书架。</p>
        <button className="btn" onClick={() => setPhase("retry")}>重试</button>
      </> :
      <><div className="ft-placeholder"/><p>正在载入旅途…</p></>}
  </div>;
}

const initial = Object.entries(jumpPoints).find(([name]) => name === params.get("start"))?.[1] ?? "/login";
const chosen = params.get("scene");
function Preview() {
  const [run, setRun] = useState<{ scene: Scene; path: string; serial: number }>({
    scene: chosen === "empty" || chosen === "problem" ? chosen : "standard",
    path: initial, serial: 0,
  });
  function restart(scene: Scene, path: string) {
    try { localStorage.removeItem(reelKey); } catch {}
    clearOpenBookHandoff();
    setRun(old => ({ scene, path, serial: old.serial + 1 }));
  }
  return <MemoryRouter key={run.serial} initialEntries={run.path === "/" ? ["/"] : ["/", run.path]}>
    <Tour scene={run.scene} restart={restart}/>
  </MemoryRouter>;
}

const root = createRoot(document.getElementById("root")!);
root.render(<Preview/>);
if (import.meta.hot) import.meta.hot.dispose(() => root.unmount());
