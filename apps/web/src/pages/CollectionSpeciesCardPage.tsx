import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { matchPath, useLocation, useNavigate, useParams } from "react-router-dom";
import { hasMessage, t, type MessageKey } from "@biotrace/messages";
import { api, type CollectionEntry, type CollectionSighting, type Rarity } from "../api";
import { PhotoViewer } from "../components/PhotoViewer";
import { FieldIcon } from "../components/FieldIcon";
import { themeSlot } from "../themes/slots";
import { ListTagRow } from "../components/ListTagRow";
import { useBackClose } from "../androidBack";
import { measureBox } from "../motion";
import { playPhotoLift } from "../photoLift";
import {
  clearPhotoLiftHandoff,
  liftBackgroundState,
  peekPhotoLiftHandoff,
  setPhotoLiftHandoff,
} from "../photoLiftHandoff";
import { restoreNamedScroll, saveNamedScroll } from "../scrollMemory";
import { useRealLocation } from "../realLocation";
import { taxonRankLabel, taxonDisplay, taxonomyRows } from "../taxonDisplay";
import { collectionOriginPath } from "../collectionNavigation";

function rarityLabel(r: Rarity) {
  const key = `rarity.${r}`;
  return hasMessage(key) ? t(key as MessageKey) : r;
}

function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString();
}

export default function CollectionSpeciesCardPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const real = useRealLocation();
  const onThisCard = Boolean(
    real && matchPath("/collection/species/:id", real.pathname)?.params.id === id,
  );
  const [entry, setEntry] = useState<CollectionEntry | null>(null);
  const [sightings, setSightings] = useState<CollectionSighting[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [liftSourceId, setLiftSourceId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(false);
  const coverOrigin = useRef(false);
  const SpeciesCover = themeSlot("speciesCover");
  const pageRef = useRef<HTMLDivElement | null>(null);
  const returnPlayed = useRef(false);
  const scrollRestoredFor = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setZoom(false);
    setEntry(null);
    setSightings([]);
    setLiftSourceId(null);
    coverOrigin.current = false;
    setError(null);
    api
      .getCollectionEntry(id)
      .then((res) => {
        if (!active) return;
        if ("redirect" in res) {
          const prefix = res.redirect.identity === "D" ? "/collection/species/pet/" : "/collection/species/";
          navigate(prefix + encodeURIComponent(res.redirect.id), { replace: true, state: location.state });
          return;
        }
        setEntry(res.entry);
        setSightings([...res.sightings].sort((left, right) => right.occurredAt.localeCompare(left.occurredAt)));
      })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : t("common.loadFailed")); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id]);

  useLayoutEffect(() => {
    if (!onThisCard || !entry) {
      if (!onThisCard) {
        returnPlayed.current = false;
        scrollRestoredFor.current = null;
      }
      return;
    }
    if (scrollRestoredFor.current !== id) {
      restoreNamedScroll(`species:${id}`, ".page-lift-overlay.is-species");
      scrollRestoredFor.current = id;
    }
    if (returnPlayed.current) return;
    const found = peekPhotoLiftHandoff();
    if (
      !found ||
      found.dir !== "close" ||
      found.origin.kind !== "species" ||
      found.origin.entryId !== id
    ) {
      return;
    }
    const page = pageRef.current;
    const match = `[data-obs-id="${found.observationId}"]`;
    const cover = page?.querySelector<HTMLElement>(`.field-specimen-paper${match} .photo-well, .species-card-cover${match}`);
    const row = page?.querySelector<HTMLElement>(`.species-sighting${match} .species-sighting-photo`);
    const face = coverOrigin.current ? cover ?? row : row ?? cover;
    if (!face || !page) return;
    returnPlayed.current = true;
    clearPhotoLiftHandoff();
    setLiftSourceId(found.observationId);
    let cancelled = false;
    void playPhotoLift({
      photoUrl: found.photoUrl,
      from: found.box,
      to: () => measureBox(face),
      page,
      hide: face,
      duration: 380,
      pageFade: "none",
      cancelled: () => cancelled,
      onLanded: () => {
        if (!cancelled) flushSync(() => setLiftSourceId(null));
      },
    });
    return () => {
      cancelled = true;
    };
  }, [onThisCard, entry, id]);

  function openSighting(observationId: string, photoUrl: string, media: HTMLElement) {
    coverOrigin.current = !media.closest(".species-sighting");
    saveNamedScroll(`species:${id}`, ".page-lift-overlay.is-species");
    setPhotoLiftHandoff({
      observationId,
      photoUrl,
      box: measureBox(media),
      dir: "open",
      origin: { kind: "species", entryId: id },
    });
    navigate(`/observations/${observationId}`, { state: liftBackgroundState(location) });
  }

  const origin = collectionOriginPath(location.state);
  const backTo = origin ?? "/collection/species";
  const backLabel = origin === "/collection" ? t("collection.title") : origin ? t("collection.treeTitle") : t("collection.speciesTitle");
  useBackClose(() => navigate(backTo));
  const names = entry && taxonDisplay(entry);
  const title = entry ? names?.title ?? t("detail.unnamed") : t("collection.speciesTitle");
  const node = entry?.taxonomy?.bt;
  const taxonomy = taxonomyRows(entry?.taxonomy)
    .filter(row => row.key !== node?.taxonId &&
      (row.rank === "order" || row.rank === "family" || (node && row.rank === "species")))
    .map(row => row.primary).join(" / ");
  return (
    <div className="stack page-species-card field-species-page" ref={pageRef}>
      <header className="page-head me-sub-head">
        <button
          className="text-link"
          type="button"
          onClick={() => navigate(backTo)}
        >
          ← {backLabel}
        </button>
        <h1 className="page-title">{title}</h1>
        {names?.scientificName && names.commonName ? (
          <p className="lede detail-scientific">{names.scientificName}</p>
        ) : null}
      </header>

      {loading && !entry ? <p className="muted">{t("app.loading")}</p> : null}
      {error ? <p className="error">{error}</p> : null}

      {entry ? (
        <>
          {entry.coverDisplayUrl && (
            <SpeciesCover key={entry.coverDisplayUrl} name={title} scientific={names?.scientificName ?? null}
              photo={entry.coverDisplayUrl} observationId={entry.coverObservationId}
              lifting={!!entry.coverObservationId && liftSourceId === entry.coverObservationId && coverOrigin.current}
              rarity={entry.rarity} date={shortDate(entry.firstCollectedAt)} zoom={() => setZoom(true)}
              open={source => {
                if (entry.coverObservationId && entry.coverDisplayUrl) {
                  openSighting(entry.coverObservationId, entry.coverDisplayUrl, source);
                }
              }} />
          )}
          {zoom && entry.coverDisplayUrl && <PhotoViewer src={entry.coverDisplayUrl} name={title}
            caption={names?.scientificName ?? undefined} close={() => setZoom(false)} />}
          {taxonomy && <p className="field-only field-classification">{taxonomy}</p>}
          <div className="species-card-marks">
            {entry.rarity && <span className={`rarity-badge rarity-${entry.rarity}`}>{rarityLabel(entry.rarity)}</span>}
            {node && <span className="muted">{taxonRankLabel(node.rank)}</span>}
            <span className="muted">
              {t("collection.speciesFirstCollected", { date: shortDate(entry.firstCollectedAt) })}
            </span>
          </div>
          <ListTagRow tags={entry.tags} />

          {/* 历次遇见为空时不写任何话：那一格既说不出「数据有误」，也不是真指路
              （正常流程不产生这个状态，见清单 collection 行）。整节连标题一起不渲染。 */}
          {sightings.length > 0 ? (
            <>
              <h2 className="section-title">{t("collection.speciesSightings")}
                <small className="field-only">{t("collection.petsSightingCount", { count: sightings.length })}</small>
              </h2>
              <div className="species-sightings">
              {sightings.map((item, index) => (
                <button
                  key={item.observationId}
                  type="button"
                  className={`species-sighting${!coverOrigin.current && liftSourceId === item.observationId ? " is-lift-source" : ""}`}
                  data-obs-id={item.observationId}
                  onPointerDown={(e) => {
                    const media = e.currentTarget.querySelector(".species-sighting-photo");
                    if (!(media instanceof HTMLElement)) return;
                    setPhotoLiftHandoff({
                      observationId: item.observationId,
                      photoUrl: item.displayUrl,
                      box: measureBox(media),
                      dir: "open",
                      origin: { kind: "species", entryId: id },
                    });
                  }}
                  onClick={(e) => {
                    const media = e.currentTarget.querySelector(".species-sighting-photo");
                    if (!(media instanceof HTMLElement)) return;
                    openSighting(item.observationId, item.displayUrl, media);
                  }}
                >
                  <img className="species-sighting-photo" src={item.displayUrl} alt="" loading="lazy" />
                  {item.tripTitle ? <strong>{item.tripTitle}</strong> : null}
                  <time className="muted" dateTime={item.occurredAt}>{shortDate(item.occurredAt)}</time>
                  {index === sightings.length - 1 && <em className="field-only">{t("collection.firstEncounter")}</em>}
                  <span className="field-only"><FieldIcon name="next" size={16}/></span>
                </button>
              ))}
              </div>
            </>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
