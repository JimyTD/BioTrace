import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { t } from "@biotrace/messages";
import { api, type Trip } from "../api";
import { prefersReducedMotion } from "../motion";
import { captureCoverBox, clearOpenBookHandoff, setOpenBookHandoff } from "../openBookHandoff";
import { peekAlbum } from "../pageCache";
import { saveContentScroll } from "../scrollMemory";
import { themeSlot } from "../themes/slots";
import { rememberTripActivity, startingTrip, useTripDisplay } from "../tripDisplay";

type Props = {
  userId: string;
  activeTripId?: string;
  children?: ReactNode;
};

export default function TripsPage({ userId, activeTripId, children }: Props) {
  const navigate = useNavigate();
  const [trips, setTrips] = useState<Trip[]>([]);
  const [initialId, setInitialId] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const previous = useRef(activeTripId);
  const prefs = useTripDisplay(userId);
  const Shelf = themeSlot("tripShelf");

  useEffect(() => {
    let active = true;
    api.listTrips()
      .then(({ trips: rows }) => {
        if (!active) return;
        setTrips(rows);
        setInitialId(startingTrip(userId, rows)?.id);
      })
      .catch(cause => {
        if (active) setError(cause instanceof Error ? cause.message : t("common.loadFailed"));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [userId]);

  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = activeTripId;
    if (activeTripId || !last) return;
    const album = peekAlbum(last);
    if (album) setTrips(rows => rows.map(row => row.id === last ? { ...row, ...album.trip } : row));
    if (prefs.pinned === last) setInitialId(last);
  }, [activeTripId, prefs.pinned]);

  async function add(mode: "new" | "join", value: string) {
    const { trip } = await (mode === "new" ? api.createTrip(value) : api.joinTrip(value));
    setTrips(rows => [trip, ...rows.filter(row => row.id !== trip.id)]);
    setError(null);
    setInitialId(trip.id);
    rememberTripActivity(userId, trip.id);
  }

  function open(trip: Trip, cover: HTMLElement) {
    if (prefersReducedMotion()) clearOpenBookHandoff();
    else setOpenBookHandoff({
      tripId: trip.id,
      coverUrl: trip.coverDisplayUrl ?? null,
      source: captureCoverBox(cover),
    });
    rememberTripActivity(userId, trip.id);
    saveContentScroll("trips");
    navigate(`/trips/${trip.id}`);
  }

  const displayed = trips.map(trip => {
    const cover = prefs.covers[trip.id];
    return cover && trip.observationCount !== 0
      ? { ...trip, coverDisplayUrl: cover, fallbackCover: trip.coverDisplayUrl }
      : trip;
  });

  return (
    <Shelf trips={displayed} activeTripId={activeTripId} initialId={initialId} pinnedId={prefs.pinned}
      loading={loading} error={error} add={add} onOpen={open}
      onSelect={id => rememberTripActivity(userId, id)}>
      {children}
    </Shelf>
  );
}
