import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { matchPath, useLocation, useNavigate, useParams } from "react-router-dom";
import { hasMessage, t, type MessageKey } from "@biotrace/messages";
import { api, type CollectionSighting, type PetCollectionEntry, type Rarity } from "../api";
import { ListTag, ListTagRow } from "../components/ListTagRow";
import { PetCaption } from "../components/PetCaption";
import { FieldIcon } from "../components/FieldIcon";
import { PhotoViewer } from "../components/PhotoViewer";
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
import { taxonRankLabel, taxonDisplay } from "../taxonDisplay";
import { petBreedLabel } from "../petIdentity";
import { collectionOriginPath } from "../collectionNavigation";

function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString();
}

function rarityLabel(r: Rarity) {
  const key = `rarity.${r}`;
  return hasMessage(key) ? t(key as MessageKey) : r;
}

export default function CollectionPetCardPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const real = useRealLocation();
  const onThisCard = Boolean(
    real &&
      (matchPath("/collection/pets/:id", real.pathname)?.params.id === id ||
        matchPath("/collection/species/pet/:id", real.pathname)?.params.id === id),
  );
  const origin = collectionOriginPath(location.state);
  const fromSpeciesIndex = Boolean(matchPath("/collection/species/pet/:id", location.pathname));
  const backTo = origin ?? (fromSpeciesIndex ? "/collection/species" : "/collection/pets");
  const backLabel = origin
    ? t(origin === "/collection" ? "collection.title" : "collection.treeTitle")
    : fromSpeciesIndex
      ? t("collection.speciesTitle")
      : t("collection.petsTitle");
  const [entry, setEntry] = useState<PetCollectionEntry | null>(null);
  const [sightings, setSightings] = useState<CollectionSighting[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [liftSourceId, setLiftSourceId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(false);
  const coverOrigin = useRef(false);
  const pageRef = useRef<HTMLDivElement | null>(null);
  const returnPlayed = useRef(false);
  const scrollRestoredFor = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setEntry(null);
    setSightings([]);
    setLiftSourceId(null);
    setZoom(false);
    coverOrigin.current = false;
    setError(null);
    api
      .getPetCollectionEntry(id)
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
      restoreNamedScroll(`pets:${id}`, ".page-lift-overlay.is-species");
      scrollRestoredFor.current = id;
    }
    if (returnPlayed.current) return;
    const found = peekPhotoLiftHandoff();
    if (
      !found ||
      found.dir !== "close" ||
      found.origin.kind !== "pets" ||
      found.origin.entryId !== id
    ) {
      return;
    }
    const page = pageRef.current;
    const match = `[data-obs-id="${found.observationId}"]`;
    const cover = page?.querySelector<HTMLElement>(`.species-card-cover${match}`);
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
    saveNamedScroll(`pets:${id}`, ".page-lift-overlay.is-species");
    setPhotoLiftHandoff({
      observationId,
      photoUrl,
      box: measureBox(media),
      dir: "open",
      origin: { kind: "pets", entryId: id },
    });
    navigate(`/observations/${observationId}`, { state: liftBackgroundState(location) });
  }

  useBackClose(() => navigate(backTo));
  const names = entry && taxonDisplay(entry);
  const title = entry ? names?.title ?? t("detail.unnamed") : t("collection.petsTitle");
  const firstVisit = sightings.at(-1);

  return (
    <div className="stack page-species-card page-pet-card" ref={pageRef}>
      <header className="page-head me-sub-head">
        <button className="text-link" type="button" onClick={() => navigate(backTo)}>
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
            <div className="pet-portrait">
              {entry.coverObservationId ? (
                <button
                  type="button"
                  aria-label={title}
                  className={`species-card-cover${coverOrigin.current && liftSourceId === entry.coverObservationId ? " is-lift-source" : ""}`}
                  data-obs-id={entry.coverObservationId}
                  onPointerDown={(e) => {
                    setPhotoLiftHandoff({
                      observationId: entry.coverObservationId!,
                      photoUrl: entry.coverDisplayUrl!,
                      box: measureBox(e.currentTarget),
                      dir: "open",
                      origin: { kind: "pets", entryId: id },
                    });
                  }}
                  onClick={(e) =>
                    openSighting(entry.coverObservationId!, entry.coverDisplayUrl!, e.currentTarget)
                  }
                >
                  <img src={entry.coverDisplayUrl} alt="" />
                </button>
              ) : (
                <div className="species-card-cover">
                  <img src={entry.coverDisplayUrl} alt="" />
                </div>
              )}
              <PetCaption entry={entry} />
              <button type="button" className="field-only pet-portrait-zoom" aria-label={t("detail.zoom")} onClick={() => setZoom(true)}>
                <FieldIcon name="zoom" size={18} />
              </button>
            </div>
          )}

          {zoom && entry.coverDisplayUrl && <PhotoViewer src={entry.coverDisplayUrl} name={title}
            caption={names?.scientificName ?? undefined} close={() => setZoom(false)} />}
          <div className="species-card-marks">
            {entry.rarity ? (
              <span className={`rarity-badge rarity-${entry.rarity}`}>{rarityLabel(entry.rarity)}</span>
            ) : null}
            <ListTag tag="domesticated" />
            {names?.rank && <span className="muted">{taxonRankLabel(names.rank)}</span>}
            <span className="muted">
              {t("collection.speciesFirstCollected", { date: shortDate(entry.firstCollectedAt) })}
            </span>
          </div>
          <ListTagRow tags={entry.tags} except={["domesticated"]} />

          {/* 历次遇见为空时不写任何话：那一格既说不出「数据有误」，也不是真指路
              （正常流程不产生这个状态）。整节连标题一起不渲染，与物种卡同处置。 */}
          {sightings.length > 0 ? (
            <>
              <h2 className="section-title">
                {t("collection.speciesSightings")}
                <small className="field-only">{t("collection.petsSightingCount", { count: sightings.length })}</small>
              </h2>
              <div className="species-sightings">
              {sightings.map((item) => (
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
                      origin: { kind: "pets", entryId: id },
                    });
                  }}
                  onClick={(e) => {
                    const media = e.currentTarget.querySelector(".species-sighting-photo");
                    if (!(media instanceof HTMLElement)) return;
                    openSighting(item.observationId, item.displayUrl, media);
                  }}
                >
                  <img className="species-sighting-photo" src={item.displayUrl} alt="" />
                  {item.tripTitle ? <strong>{item.tripTitle}</strong> : null}
                  <span className="muted">
                    {petBreedLabel({ domesticated: true, breedZh: item.breedZh })}
                  </span>
                  <span className="muted">
                    {shortDate(item.occurredAt)}
                    {item === firstVisit && <em className="field-only pet-first">{t("collection.firstEncounter")}</em>}
                  </span>
                  <span className="field-only pet-visit-arrow"><FieldIcon name="next" size={17} /></span>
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
