import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import maplibregl, { Map } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { t } from "@biotrace/messages";
import { api, type Observation } from "../api";
import { taxonDisplay, taxonRankLabel } from "../taxonDisplay";
import { MapMarker, visibleGroups } from "../components/MapMarkers";
import { hasValidCoords } from "../geo";
import { easeOutCubic, prefersReducedMotion, tween } from "../motion";
import { getActiveTheme } from "../themes";
import {
  AUTO_FIT_MAX_ZOOM,
  DEFAULT_MAP_CENTER,
  DEFAULT_MAP_ZOOM,
  USER_MAX_ZOOM,
  attachBasemapFallback,
  fetchTiandituKeys,
  mapStyleForKeys,
} from "../map/style";

function obsTitle(obs: Observation) {
  if (obs.status === "pending_settle") return t("status.pending_settle");
  if (obs.status === "analyzing") return t("status.analyzing");
  const names = taxonDisplay(obs);
  const title = names.title ?? t("map.observationFallback");
  if (obs.status !== "settled" || !obs.catalogTaxon) return title;
  return [title, taxonRankLabel(names.rank), obs.rarity].filter(Boolean).join(" · ");
}

function obsHref(obs: Observation) {
  return obs.status === "pending_settle" ? `/settle/${obs.id}` : `/observations/${obs.id}`;
}

export default function MapPage() {
  const photoMode = getActiveTheme() === "clear";
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<Map | null>(null);
  const [observations, setObservations] = useState<Observation[]>([]);
  const [groups, setGroups] = useState<Observation[][]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState<Observation | null>(null);
  const [sheet, setSheet] = useState<Observation | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const sheetOpen = useRef(false);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    let cancelled = false;
    let detachFallback: (() => void) | undefined;
    let map: Map | null = null;

    void (async () => {
      const keys = await fetchTiandituKeys();
      if (cancelled || !containerRef.current) return;
      map = new maplibregl.Map({
        container: containerRef.current,
        style: mapStyleForKeys(keys),
        center: DEFAULT_MAP_CENTER,
        zoom: DEFAULT_MAP_ZOOM,
        maxZoom: USER_MAX_ZOOM,
      });
      map.addControl(new maplibregl.NavigationControl({ visualizePitch: false }), "top-right");
      map.on("load", () => {
        if (!cancelled) setMapReady(true);
      });
      map.on("click", () => setSelected(null));

      detachFallback = attachBasemapFallback(map, keys);
      mapRef.current = map;
    })();

    return () => {
      cancelled = true;
      detachFallback?.();
      map?.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    api
      .listMappedObservations()
      .then(({ observations }) => {
        if (cancelled) return;
        setObservations(observations.filter((obs) => hasValidCoords(obs.lat, obs.lng)));
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : t("map.loadFailed"));
      })
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map || !observations.length) return;
    const bounds = new maplibregl.LngLatBounds();
    for (const obs of observations) bounds.extend([obs.lng!, obs.lat!]);
    const padding = photoMode ? { left: 42, top: 104, right: 84, bottom: 50 } : 48;
    map.fitBounds(bounds, { padding, maxZoom: AUTO_FIT_MAX_ZOOM, duration: 0 });
    if (!photoMode) {
      setGroups(observations.map(obs => [obs]));
      return;
    }
    const refresh = () => setGroups(visibleGroups(map, observations));
    refresh();
    map.on("moveend", refresh);
    return () => { map.off("moveend", refresh); };
  }, [mapReady, observations, photoMode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    map.resize();
    if (photoMode && sheet) {
      const point = map.project([sheet.lng!, sheet.lat!]);
      const { clientHeight, clientWidth } = map.getContainer();
      if (point.y < 60 || point.y > clientHeight - 30 || point.x < 25 || point.x > clientWidth - 25) {
        map.panTo([sheet.lng!, sheet.lat!], { duration: 0 });
      }
    }
  }, [sheet, mapReady, photoMode]);

  useLayoutEffect(() => {
    const wrap = containerRef.current;
    if (!wrap || prefersReducedMotion()) return;
    wrap.style.opacity = "0";
    wrap.style.transform = "translateY(22%)";
    let cancelled = false;
    void tween(
      520,
      (t) => {
        const e = easeOutCubic(t);
        wrap.style.opacity = String(e);
        wrap.style.transform = `translateY(${(1 - e) * 22}%)`;
      },
      () => cancelled,
    ).then(() => {
      if (cancelled) return;
      wrap.style.opacity = "";
      wrap.style.transform = "";
      mapRef.current?.resize();
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useLayoutEffect(() => {
    if (selected) setSheet(selected);
  }, [selected]);

  useLayoutEffect(() => {
    const el = sheetRef.current;
    if (!el || !sheet) return;
    const opening = Boolean(selected);
    if (opening && sheetOpen.current) {
      el.style.transform = "translateY(0)";
      return;
    }
    if (!opening && !sheetOpen.current) return;
    if (prefersReducedMotion()) {
      el.style.transform = opening ? "translateY(0)" : "translateY(100%)";
      sheetOpen.current = opening;
      if (!opening) setSheet(null);
      return;
    }
    let cancelled = false;
    if (opening) {
      sheetOpen.current = true;
      el.style.transform = "translateY(100%)";
      void tween(
        320,
        (t) => {
          el.style.transform = `translateY(${(1 - easeOutCubic(t)) * 100}%)`;
        },
        () => cancelled,
      ).then(() => {
        if (!cancelled) el.style.transform = "translateY(0)";
      });
    } else {
      void tween(
        240,
        (t) => {
          el.style.transform = `translateY(${easeOutCubic(t) * 100}%)`;
        },
        () => cancelled,
      ).then(() => {
        if (cancelled) return;
        sheetOpen.current = false;
        setSheet(null);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [selected, sheet]);

  const empty = loaded && !error && !observations.length && !selected;
  const siblings = sheet && photoMode ? groups.find(group => group.includes(sheet)) : null;
  const pending = photoMode && sheet?.status === "pending_settle";

  return (
    <div className="page-map">
      <div className="map-wrap" ref={containerRef} />
      {mapReady && mapRef.current && groups.map(members => (
        <MapMarker
          key={members[0].id}
          map={mapRef.current!}
          members={members}
          photoMode={photoMode}
          selected={selected}
          title={obsTitle}
          select={setSelected}
        />
      ))}
      {observations.length > 0 && (
        <div className="field-map-count" hidden={!photoMode}>
          <svg width="15" height="20" viewBox="0 0 18 24" fill="currentColor" aria-hidden="true">
            <path d="M9 1 16 22 9 17 2 22Z" fill="none" stroke="currentColor" strokeLinejoin="round" />
            <path d="M9 1 9 17 2 22Z" />
          </svg>
          {t("trips.photoCount", { count: observations.length })}
        </div>
      )}
      {empty ? <p className="map-empty">{t("map.empty")}</p> : null}
      {error ? <p className="map-empty error">{error}</p> : null}
      {sheet ? (
        <div className="map-sheet" ref={sheetRef}>
          <Link className="map-sheet-main" to={obsHref(sheet)}>
            {pending ? <span className="map-sheet-thumb field-map-sealed" aria-hidden="true">✦</span>
              : <img className="map-sheet-thumb" src={sheet.displayUrl} alt="" />}
            <span className="map-sheet-copy">
              <strong>{obsTitle(sheet)}</strong>
              <span className="muted">
                {sheet.locationLabel ||
                  `${sheet.lat?.toFixed(5)}, ${sheet.lng?.toFixed(5)}`}
              </span>
              {sheet.capturedAt && <time hidden={!photoMode} dateTime={sheet.capturedAt}>{new Date(sheet.capturedAt).toLocaleString()}</time>}
            </span>
          </Link>
          <Link className="btn secondary" to={`/trips/${sheet.tripId}`}>
            {t("map.openTrip")}
          </Link>
          <button hidden={!photoMode} className="field-map-close" type="button" aria-label={t("common.close")} onClick={() => setSelected(null)}>×</button>
          {siblings && siblings.length > 1 && (
            <button type="button" className="field-map-next" onClick={() => setSelected(siblings[(siblings.indexOf(sheet) + 1) % siblings.length])}>
              {t("collection.reelNext")} →
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}
