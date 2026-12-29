import { t, type MessageKey } from "@biotrace/messages";

export function GradeMark({ grade }: { grade: string }) {
  return <span className={`fa-grade fa-grade-${grade}`} title={t(`rarity.${grade}` as MessageKey)}>{grade}</span>;
}

const strokes = {
  back: "M20 12H4m7-7-7 7 7 7",
  next: "M4 12h16m-7-7 7 7-7 7",
  close: "M6 6l12 12M18 6 6 18",
  album: "M5 18V5a2 2 0 0 1 2-2h12v14H7a2 2 0 1 0 0 4h12M9 3v14",
  collection: "M8 4h12v16H8zM5 6v12m-3-10v8M12 13c-1-4 3-5 5-5 0 3-1 6-5 5Zm0 0-1 2",
  grid: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  single: "M4 3h16v12H4zM4 19h16",
  check: "M4 12l5 5L20 6",
  pin: "M19 10c0 5-7 12-7 12S5 15 5 10a7 7 0 1 1 14 0ZM14.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z",
  expand: "M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6",
  down: "M6 9l6 6 6-6",
  reset: "M3 10a9 9 0 1 1 2 8M3 4v6h6",
};

export function Glyph({ name, size = 20 }: { name: keyof typeof strokes; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
    strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.75"><path d={strokes[name]} /></svg>;
}
