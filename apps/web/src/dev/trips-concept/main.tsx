import { useContext, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter, Link, useMatch, useNavigate, useParams, Route, Routes } from "react-router-dom";
import { t } from "@biotrace/messages";
import { api } from "../../api";
import { applyTheme, isThemeId, type ThemeId } from "../../themes/core";
import { Icon, type OpenBook } from "../../components/journey/Book";
import { FieldShelf } from "../../components/journey/FieldShelf";
import { OpenBookCloseContext } from "../../components/TripBookLayer";
import TripDisplayDialog from "../../components/TripDisplayDialog";
import { captureCoverBox, clearOpenBookHandoff, setOpenBookHandoff } from "../../openBookHandoff";
import { prefersReducedMotion } from "../../motion";
import { themeSlot, type TripShelfProps } from "../../themes/slots";
import { sampleTrips, sharedSample, type PreviewTrip } from "./fixtures";
import { draftText } from "./copy";
import "../../styles.css";
import "../../themes/clear.css";
import "../../themes/daylight.css";
import "../../components/journey/shelf.css";
import "./layout.css";

const params = new URLSearchParams(window.location.search);
const requestedTheme = params.get("theme");
const startingTheme = isThemeId(requestedTheme) ? requestedTheme : "clear";
const source = params.get("data") ?? "samples";
applyTheme(startingTheme);

function AlbumPreview({ trip, pinned, cover, save }: {
  trip: PreviewTrip;
  pinned: boolean;
  cover: string | null;
  save: (pinned: boolean, cover: string | null) => void;
}) {
  const closeBook = useContext(OpenBookCloseContext);
  const [photos, setPhotos] = useState(trip.samplePhotos ?? []);
  const [selected, setSelected] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  useEffect(() => {
    if (source !== "live" || trip.samplePhotos) return;
    let active = true;
    api.listTripObservations(trip.id).then(result => { if (active) setPhotos(result.observations.map(o => o.displayUrl)); }).catch(() => {});
    return () => { active = false; };
  }, [trip.id, trip.samplePhotos]);
  return <div className="journey-album">
    <div className="album-head-row">
      <button type="button" className="journey-back" onClick={() => closeBook?.()}><Icon name="arrow-left" />{t("trips.title")}</button>
      <button type="button" className="text-link" onClick={() => setChoosing(true)}>{t("album.cover")}</button>
    </div>
    {choosing && <TripDisplayDialog photos={photos} initial={{ pinned, cover }} onSave={save}
      hint={draftText("displayHint")} onDismiss={() => setChoosing(false)} />}
    <h1>{trip.title}</h1><p className="journey-album-meta">{[trip.dateSummary, trip.placeSummary].filter(Boolean).join(" · ")}</p>
    {photos.length ? <div className="journey-album-grid">{photos.map((photo, index) => <button type="button" key={`${photo}-${index}`} onClick={() => setSelected(photo)} aria-label={`${t("trips.manageBack")} ${index + 1}`}><img src={photo} alt="" loading="lazy" /><span>{String(index + 1).padStart(2, "0")}</span></button>)}</div> : <p className="journey-empty">{t("album.empty")}</p>}
    {selected ? <PhotoView photo={selected} close={() => setSelected(null)} /> : null}
  </div>;
}

function PhotoView({ photo, close }: { photo: string; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="journey-photo-dialog" onCancel={close} onClick={close}><button type="button" className="journey-icon-button" aria-label={t("common.close")} title={t("common.close")} onClick={close}><Icon name="x" /></button><img src={photo} alt="" /></dialog>;
}

function Preview({ trips, add, loading, error, portrait }: {
  trips: PreviewTrip[];
  add: (trip: PreviewTrip) => void;
  loading: boolean;
  error: boolean;
  portrait?: boolean;
}) {
  const { id } = useParams();
  const [pinnedId, setPinnedId] = useState<string>();
  const [covers, setCovers] = useState<Record<string, string | null>>({});
  const [last, setLast] = useState<string>();
  const current = trips.find(row => row.id === id);
  const navigate = useNavigate();
  const open: OpenBook = (trip, cover) => {
    setLast(trip.id);
    if (prefersReducedMotion()) clearOpenBookHandoff();
    else setOpenBookHandoff({ tripId: trip.id, coverUrl: trip.coverDisplayUrl ?? null, source: captureCoverBox(cover) });
    navigate(`/trips/${trip.id}`);
  };
  const props: TripShelfProps = {
    trips: trips.map(trip => ({ ...trip, coverDisplayUrl: covers[trip.id] ?? trip.coverDisplayUrl })),
    loading, error: error ? t("common.loadFailed") : null,
    initialId: pinnedId ?? last, pinnedId, activeTripId: current?.id, onSelect: setLast, onOpen: open,
    add: async (mode, value) => {
      if (mode === "join" && value.toUpperCase() !== "DEMO26") throw new Error(t("share.inviteInvalid"));
      add(mode === "join" ? sharedSample() : {
        id: `local-${Date.now()}`, title: value, userId: "preview", createdAt: new Date().toISOString(),
        observationCount: 0, coverDisplayUrl: null, memberCount: 1, samplePhotos: [],
      });
    },
    children: current && <AlbumPreview trip={current} pinned={pinnedId === current.id} cover={covers[current.id] ?? null}
      save={(pinned, cover) => {
        setPinnedId(previous => pinned ? current.id : previous === current.id ? undefined : previous);
        setCovers(previous => ({ ...previous, [current.id]: cover }));
      }} />,
  };
  const Shelf = themeSlot("tripShelf");
  return portrait == null && Shelf !== FieldShelf ? <Shelf {...props} /> : (
    <FieldShelf {...props} previewPortrait={portrait}
      sampleHint={<p className="journey-demo-code">{draftText("sampleCode")} <code>DEMO26</code></p>} />
  );
}

function App() {
  const [theme, setTheme] = useState<ThemeId>(startingTheme);
  const comparing = params.has("format");
  const [portrait, setPortrait] = useState(params.get("format") !== "landscape");
  const inAlbum = useMatch("/trips/:id");
  const [trips, setTrips] = useState<PreviewTrip[]>(() => source === "live" ? [] : sampleTrips(source));
  const [loading, setLoading] = useState(source === "live");
  const [error, setError] = useState(false);
  const navigate = useNavigate();
  useEffect(() => {
    if (source !== "live") return;
    let active = true;
    api.listTrips().then(result => { if (active) setTrips(result.trips); }).catch(() => { if (active) setError(true); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  function changeTheme(value: string) {
    if (!isThemeId(value)) return;
    applyTheme(value); setTheme(value);
    const url = new URL(window.location.href); url.searchParams.set("theme", value); window.history.replaceState(window.history.state, "", url);
  }
  function changeSource(value: string) {
    const url = new URL(window.location.href); url.searchParams.set("data", value); url.hash = "/"; window.location.assign(url);
  }
  const shelf = (
    <Preview trips={trips} loading={loading} error={error} portrait={comparing ? portrait : undefined} add={trip => {
      setTrips(rows => [trip, ...rows.filter(row => row.id !== trip.id)]);
      setError(false);
      navigate("/");
    }} />
  );
  return (
    <div className="journey-workbench">
      <div className="app-shell">
        <header className="app-topbar">
          <span className="app-wordmark"><span className="journey-snail" />{t("app.name")}</span>
          {comparing && <div className="journey-format" role="group" aria-label={draftText("format")}>
            {(["portrait", "landscape"] as const).map(format => (
              <button key={format} type="button" disabled={!!inAlbum}
                aria-pressed={portrait === (format === "portrait")} onClick={() => {
                  setPortrait(format === "portrait");
                  const url = new URL(window.location.href);
                  url.searchParams.set("format", format);
                  window.history.replaceState(window.history.state, "", url);
                }}>{draftText(format)}</button>
            ))}
          </div>}
          <details className="journey-review" onKeyDown={event => {
            if (event.key === "Escape") event.currentTarget.open = false;
          }} onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }}>
            <summary>{draftText("title")}</summary>
            <div className="journey-reviewbar">
              <label>{draftText("theme")}
                <select value={theme} onChange={event => changeTheme(event.target.value)}>
                  <option value="clear">{t("theme.clear")}</option>
                  <option value="daylight">{t("theme.daylight")}</option>
                </select>
              </label>
              <label>{draftText("data")}
                <select value={source} onChange={event => changeSource(event.target.value)}>
                  {(["samples", "single", "many", "empty", "long", "live"] as const).map(key =>
                    <option value={key} key={key}>{draftText(key)}</option>)}
                </select>
              </label>
              <a href="/" target="_top">{draftText("original")} ↗</a>
            </div>
          </details>
        </header>
        <main className="content">
          <Routes>
            <Route path="/" element={shelf} />
            <Route path="/trips/:id" element={shelf} />
          </Routes>
        </main>
        <nav className="nav">
          <Link className="active" to="/">{t("nav.trips")}</Link>
          <a href="/map">{t("nav.map")}</a>
          <a href="/collection">{t("nav.collection")}</a>
          <a href="/me">{t("nav.me")}</a>
        </nav>
      </div>
    </div>
  );
}
const root = createRoot(document.querySelector("#root")!);
root.render(<HashRouter><App /></HashRouter>);
if (import.meta.hot) import.meta.hot.dispose(() => root.unmount());
