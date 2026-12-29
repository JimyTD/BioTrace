import { useEffect, useMemo, useRef, useState } from "react";
import { type Specimen } from "../field-album/data";
import { seed, volume, indexPhotos, jacketOf, photoOf, isPet, type FieldPhoto, type Volume } from "./model";

export const reelKey = "bt_preview_field_tour_v1";
export type Scene = "standard" | "empty" | "problem";

export function useSession(scene: Scene) {
  const [initial] = useState(seed);
  const [books, setBooks] = useState<Volume[]>(scene === "empty" ? [] : initial.books);
  const [photos, setPhotos] = useState<FieldPhoto[]>(() => {
    if (scene === "empty") return [];
    if (scene === "problem") {
      const copy = initial.photos.slice();
      copy[0] = { ...copy[0], status: "failed" };
      return copy;
    }
    return initial.photos;
  });
  const [profile, setProfile] = useState({ name: "林溪", email: "lin@example.test", used: scene === "empty" ? 0 : 12, limit: 100 });
  const [pinned, setPinned] = useState<string>();
  const [last, setLast] = useState<string>();
  const [covers, setCovers] = useState<Record<string, string | null>>({});
  const [wide, setWide] = useState(false);
  const [audio, setAudio] = useState(true);
  const [fresh, setFresh] = useState<string>();
  const timers = useRef(new Map<string, number>());
  useEffect(() => () => {
    for (const timer of timers.current.values()) window.clearTimeout(timer);
  }, []);

  const trips = useMemo(() => books.map(book =>
    jacketOf(book, photos.filter(photo => photo.tripId === book.id), covers[book.id])),
  [books, photos, covers]);
  const entries = useMemo(() => indexPhotos(photos), [photos]);
  const pets = entries.filter(isPet);

  function patchBook(id: string, patch: Partial<Volume>) {
    setBooks(rows => rows.map(book => book.id === id ? { ...book, ...patch } : book));
    if (patch.title) setPhotos(rows => rows.map(photo => photo.tripId === id ? { ...photo, trip: patch.title! } : photo));
  }

  function patchPhoto(uid: string, patch: Partial<FieldPhoto>) {
    setPhotos(rows => rows.map(photo => photo.uid === uid ? { ...photo, ...patch } : photo));
  }

  function dropBook(id: string) {
    setBooks(rows => rows.filter(book => book.id !== id));
    setPhotos(rows => rows.filter(photo => photo.tripId !== id));
    if (last === id) setLast(undefined);
    if (pinned === id) setPinned(undefined);
  }

  function setDisplay(id: string, fixed: boolean, image: string | null) {
    setPinned(current => fixed ? id : current === id ? undefined : current);
    setCovers(current => ({ ...current, [id]: image }));
  }

  async function addBook(mode: "new" | "join", value: string) {
    const join = mode === "join";
    if (join && value.toUpperCase() !== "DEMO26") {
      const existing = books.find(book => book.inviteCode === value.toUpperCase());
      if (existing) throw new Error(existing.allowJoin ? "这本旅途已经在书架上了" : "这本旅途已关闭共享");
      throw new Error("共享码无效，试试 DEMO26");
    }
    const id = join ? "shared" : "trip-" + Date.now();
    const existing = books.find(book => book.id === id);
    const created = join ? {
      ...volume(id, "沿着芦苇荡", "西溪 · 水岸", ["鹿鸣"]), isAdmin: false, userId: "peer",
    } : volume(id, value);
    setBooks(rows => [existing ?? created, ...rows.filter(book => book.id !== id)]);
    if (join && !existing) {
      const photo = photoOf(initial.photos[0], created, "shared-red", 6, { author: "鹿鸣", place: "芦苇荡", date: "2026.08.18" });
      setPhotos(rows => [...rows, photo]);
    }
    setLast(id);
  }

  function processPhoto(uid: string) {
    window.clearTimeout(timers.current.get(uid));
    timers.current.set(uid, window.setTimeout(() => {
      patchPhoto(uid, { status: "pending" });
      timers.current.delete(uid);
    }, 1900));
  }

  function upload(book: Volume, batch: Specimen[], clue: string) {
    const now = new Date();
    const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(value => String(value).padStart(2,"0")).join(".");
    const time = now.toTimeString().slice(0,5);
    const created = batch.map((item, index) => photoOf(item, book, `added-${now.getTime()}-${index}`, photos.length + index, {
      date, time, clue, status: "analyzing", place: "", lat: null, lng: null,
    }));
    setPhotos(rows => [...created, ...rows]);
    created.forEach(row => processPhoto(row.uid));
    setLast(book.id);
    setProfile(old => ({ ...old, used: old.used + created.length }));
  }

  function identify(item: FieldPhoto, clue: string) {
    patchPhoto(item.uid, { clue, status: "analyzing" });
    processPhoto(item.uid);
    setProfile(old => ({ ...old, used: old.used + 1 }));
  }

  function collect(item: FieldPhoto) {
    setPhotos(rows => [{ ...item, status: "collected" }, ...rows.filter(photo => photo.uid !== item.uid)]);
    setFresh(item.id);
    try { localStorage.removeItem(reelKey); } catch {}
  }

  return { trips, photos, entries, pets, profile, setProfile, pinned, covers, setDisplay, last, setLast,
    wide, setWide, audio, setAudio, fresh, setFresh, patchBook, dropBook, addBook, patchPhoto,
    upload, identify, collect, remove: (uid: string) => setPhotos(rows => rows.filter(photo => photo.uid !== uid)) };
}

export type Session = ReturnType<typeof useSession>;
