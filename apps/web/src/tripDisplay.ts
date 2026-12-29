import { useSyncExternalStore } from "react";
import type { Observation, Trip } from "./api";

type Preferences = {
  pinned?: string;
  last?: string;
  covers: Partial<Record<string, string>>;
};

const cache = new Map<string, Preferences>();
const listeners = new Set<() => void>();
const key = (userId: string) => `bt_trip_display_v1:${userId}`;
const validCover = (url: unknown): url is string =>
  typeof url === "string" && /^\/api\/files\/[\w-]+\/display\.jpg$/.test(url);

function get(userId: string) {
  const existing = cache.get(userId);
  if (existing) return existing;
  const prefs: Preferences = { covers: {} };
  try {
    const saved = JSON.parse(localStorage.getItem(key(userId)) ?? "null");
    if (typeof saved?.pinned === "string") prefs.pinned = saved.pinned;
    if (typeof saved?.last === "string") prefs.last = saved.last;
    for (const [id, url] of Object.entries(saved?.covers ?? {})) {
      if (validCover(url)) prefs.covers[id] = url;
    }
  } catch {
    cache.set(userId, prefs);
    return prefs;
  }
  cache.set(userId, prefs);
  return prefs;
}

function update(userId: string, prefs: Preferences) {
  cache.set(userId, prefs);
  for (const listener of listeners) listener();
  try {
    localStorage.setItem(key(userId), JSON.stringify(prefs));
  } catch {
    return;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useTripDisplay(userId: string) {
  return useSyncExternalStore(subscribe, () => get(userId));
}

export function readTripDisplay(userId: string, tripId: string) {
  const prefs = get(userId);
  return { pinned: prefs.pinned === tripId, cover: prefs.covers[tripId] ?? null };
}

export function saveTripDisplay(userId: string, tripId: string, pinned: boolean, cover: string | null) {
  const prefs = get(userId);
  const covers = { ...prefs.covers };
  if (validCover(cover)) covers[tripId] = cover;
  else delete covers[tripId];
  const pin = pinned ? tripId : prefs.pinned === tripId ? undefined : prefs.pinned;
  update(userId, { ...prefs, pinned: pin, covers });
}

export function rememberTripActivity(userId: string, tripId: string) {
  const prefs = get(userId);
  if (prefs.last !== tripId) update(userId, { ...prefs, last: tripId });
}

export function validateTripCover(userId: string, tripId: string, observations: Observation[]) {
  const { pinned, cover } = readTripDisplay(userId, tripId);
  if (cover && !observations.some(obs =>
    obs.displayUrl === cover && obs.status !== "pending_settle" && obs.status !== "analyzing")) {
    saveTripDisplay(userId, tripId, pinned, null);
  }
}

export function startingTrip(userId: string, trips: Trip[]) {
  const { pinned, last } = get(userId);
  return trips.find(trip => trip.id === pinned) ?? trips.find(trip => trip.id === last) ?? trips[0];
}
