const strokes = {
  trips: "M5 18V5a2 2 0 0 1 2-2h12v14H7a2 2 0 1 0 0 4h12M9 3v14",
  map: "M2 6l6-3 8 3 6-3v15l-6 3-8-3-6 3zm6-3v15m8-12v15",
  collection: "M8 4h12v16H8zM5 6v12m-3-10v8M12 13c-1-4 3-5 5-5 0 3-1 6-5 5Zm0 0-1 2",
  me: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0",
  add: "M4 12h16M12 4v16",
  pin: "M19 10c0 5-7 12-7 12S5 15 5 10a7 7 0 1 1 14 0ZM14.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z",
  zoom: "M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6",
  next: "M4 12h16m-7-7 7 7-7 7",
  go: "M5 19 19 5M6 5h13v13",
  close: "M6 6l12 12M18 6 6 18",
  camera: "M3 7h4l2-3h6l2 3h4v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z",
  grid: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  wide: "M4 3h16v12H4zM4 19h16",
  trash: "M4 6h16m-11 0V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7",
};

export function FieldIcon({ name, size = 20 }: { name: keyof typeof strokes; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="field-icon"
      fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.75">
      <path d={strokes[name]} />
    </svg>
  );
}
