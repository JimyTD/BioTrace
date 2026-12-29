import type { Trip } from "../../api";
import { album, cover, type Specimen } from "../field-album/data";

export type FieldPhoto = Specimen & {
  uid: string;
  tripId: string;
  lat: number | null;
  lng: number | null;
  status: "pending" | "collected" | "analyzing" | "failed" | "keepsake";
  author: string;
  clue?: string;
};

export type Volume = Trip & {
  members: string[];
  manual?: boolean;
  place: string;
  jacket?: string;
};

export const places = [
  [30.255,120.128], [30.268,120.118], [30.264,120.11], [30.258,120.114], [30.27,120.129],
  [30.25,120.115], [30.254,120.131], [30.267,120.108], [30.26,120.124], [30.263,120.131],
];

export function volume(id: string, title: string, place = "", members: string[] = []): Volume {
  const inviteCode = "FA" + id.slice(-5).toUpperCase();
  return { id, title, userId: "tour", isAdmin: true, createdAt: "2026-09-18", place, members, allowJoin: true, inviteCode };
}

function pet(id: string, name: string, scientific: string, family: string, photo: string, notes: string): Specimen {
  return {
    id, rowKey: id, name, scientific, family, photo: "/proto/pets-page/" + photo + ".jpg",
    order: "食肉目", date: "2026.08.09", time: "17:28", place: "湖边草坪", trip: "周末，去公园",
    blurb: notes, habitat: "", habit: "", season: "", grade: "N", notes, occurrences: [],
  };
}

const cat = pet("cat", "家猫", "Felis catus", "猫科", "cat-orange", "转过小巷，它正好从墙头探出脑袋。");
const dog = pet("dog", "家犬", "Canis lupus familiaris", "犬科", "dog-corgi", "散步到一半，它决定在草地上休息一会儿。");
export const samples = [...album, cat, dog];
export const isPet = (entry: Specimen) => entry.id === "cat" || entry.id === "dog";

export function photoOf(item: Specimen, book: Volume, uid: string, index: number, changes: Partial<FieldPhoto> = {}): FieldPhoto {
  const [lat, lng] = places[index % places.length];
  return {
    ...item, uid, tripId: book.id, trip: book.title, lat, lng, status: "collected",
    author: "我", occurrences: [], ...changes,
  };
}

export function seed() {
  const woods = { ...volume("forest", "山林里的九月", "浙江 · 杭州", ["阿树", "小满"]), jacket: cover };
  const park = volume("park", "周末，去公园", "浙江 · 杭州");
  const marsh = volume("marsh", "西溪看水", "杭州 · 西溪", ["小满"]);
  const rain = volume("rain", "雨后的清晨", "浙江 · 杭州");
  const empty = volume("next", "下一站，还没想好");
  const books = [woods, park, marsh, rain, empty];
  const [red, butterfly, squirrel, mushroom, bird] = album;
  const photos = [
    photoOf(red, woods, "red", 0),
    photoOf(butterfly, woods, "wings", 1, { status: "pending" }),
    photoOf(squirrel, woods, "squirrel", 2, { author: "阿树" }),
    photoOf(mushroom, woods, "mushroom", 3),
    photoOf(bird, woods, "bird", 4, { author: "小满" }),
    photoOf(cat, park, "cat", 5, { place: "公园南门" }),
    photoOf(dog, park, "dog", 6, { time: "16:35" }),
    photoOf(squirrel, park, "pine", 7, { ...squirrel.occurrences[1], trip: park.title }),
    photoOf(red, marsh, "pond", 8, { ...red.occurrences[1], trip: marsh.title, author: "小满" }),
    photoOf(bird, marsh, "reed", 9, { date: "2026.07.03", time: "07:12", place: "水边林带" }),
    photoOf(mushroom, rain, "rain", 3, { date: "2025.06.12", time: "18:08", place: "石阶旁" }),
    photoOf(red, rain, "first", 5, { ...red.occurrences[2], trip: rain.title }),
    photoOf(cat, rain, "tabby", 6, { photo: "/proto/pets-page/cat-tabby.jpg", date: "2025.06.12", time: "12:18", place: "老街" }),
    photoOf(red, rain, "trail", 7, { photo: cover, status: "keepsake", name: "林间光影", date: "2025.06.12", time: "09:42", place: "林间步道", lat: null, lng: null }),
  ];
  return { books, photos };
}

export function jacketOf(book: Volume, rows: FieldPhoto[], chosen?: string | null): Volume {
  const dates = rows.map(row => row.date).sort();
  const first = dates[0];
  const last = dates.at(-1);
  const range = first === last ? first : first + " — " + (first.slice(0,4) === last?.slice(0,4) ? last?.slice(5) : last);
  return {
    ...book,
    dateSummary: book.manual ? book.dateSummary : range,
    placeSummary: book.manual ? book.placeSummary : book.place || rows.find(row => row.place)?.place,
    coverDisplayUrl: rows.find(row => row.photo === chosen)?.photo ?? book.jacket ?? rows[0]?.photo ?? null,
    observationCount: rows.length,
    memberCount: book.members.length + 1,
  };
}

export function indexPhotos(rows: FieldPhoto[]) {
  const groups = new Map<string, FieldPhoto[]>();
  for (const photo of rows) {
    if (photo.status !== "collected") continue;
    if (!groups.has(photo.id)) groups.set(photo.id, []);
    groups.get(photo.id)!.push(photo);
  }
  return Array.from(groups.values(), visits => {
    visits.sort((first, second) => second.date.localeCompare(first.date) || second.time.localeCompare(first.time));
    return { ...visits[0], occurrences: visits };
  });
}

export type Entry = ReturnType<typeof indexPhotos>[number];
