import type { CSSProperties } from "react";
import { t } from "@biotrace/messages";
import type { Trip } from "../../api";

export type BookProps = { trip: Trip & { fallbackCover?: string | null }; volume: number; pinned?: boolean };

const paths = {
  plus: "M12 4v16M4 12h16",
  search: "M17 17l5 5M19 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0Z",
  x: "M5 5l14 14M19 5 5 19",
  users: "M15 20v-1a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v1M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM16 4a3.5 3.5 0 0 1 0 7m1 3q5 1 5 6",
  "arrow-left": "M20 12H4m7-7-7 7 7 7",
  "arrow-up-right": "M6 18 18 6M6 6h12v12",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  book: "M4 5a2 2 0 0 1 2-2h14v15H6a2 2 0 0 0 0 4h14M4 5v15M8 3v15",
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg className="journey-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}

function Frond() {
  return (
    <svg className="journey-frond" viewBox="0 0 96 96" fill="currentColor" aria-hidden="true">
      <path d="M13 90Q56 55 71 14" stroke="currentColor" strokeWidth="2" fill="none" />
      <path d="M68 21Q63 11 77 2Q78 13 68 21"/>
      {Array.from({ length: 9 }, (_, index) => {
        const fraction = index / 10;
        const left = 71 - 30 * fraction - 28 * fraction ** 2;
        const top = 14 + 82 * fraction - 6 * fraction ** 2;
        const size = .48 + .53 * Math.sin(Math.PI * fraction);
        return <g key={index} transform={`translate(${left} ${top + 6}) scale(${size})`}>
          <path d="M-3 3Q-18 -6 -10 -28Q-1 -17 -3 3"/>
          <path d="M-3 3Q8 -12 30 -7Q18 4 -3 3"/>
        </g>;
      })}
    </svg>
  );
}

function Jacket({ trip, volume, pinned }: BookProps) {
  return (
    <>
      <span className="journey-binding" data-binding={volume % 5}>
        <span className="journey-serial">{String(volume).padStart(2, "0")}</span>
        <span className="journey-snail" />
      </span>
      {!trip.coverDisplayUrl && <span className="journey-blank">{String(volume).padStart(2, "0")}</span>}
      <span className="journey-imprint">
        <span className="journey-label">
          <strong className="journey-title">{trip.title}</strong>
          {trip.dateSummary && <span className="journey-date">{trip.dateSummary}</span>}
        </span>
        {pinned && <Frond />}
      </span>
      <span className="journey-gloss" />
    </>
  );
}

export function BookCover({ trip, volume, pinned, eager = true }: BookProps & { eager?: boolean }) {
  return (
    <span className="journey-book trip-cover-slot" aria-hidden="true">
      <span className="trip-cover">
        <span className="trip-cover-media" />
        <span className="trip-cover-window">
          {trip.coverDisplayUrl ? (
            <img className="trip-cover-photo" src={trip.coverDisplayUrl} alt="" draggable={false}
              loading={eager ? "eager" : "lazy"} onError={event => {
                if (trip.fallbackCover && event.currentTarget.getAttribute("src") !== trip.fallbackCover) {
                  event.currentTarget.src = trip.fallbackCover;
                }
              }} />
          ) : <span className="trip-cover-placeholder" />}
        </span>
        <Jacket trip={trip} volume={volume} pinned={pinned} />
      </span>
    </span>
  );
}

export type OpenBook = (trip: Trip, cover: HTMLElement) => void;

export function Entry({ trip, volume, pinned, active, featured, selected, select, onOpen }: BookProps & {
  active: boolean;
  featured: boolean;
  selected?: boolean;
  select?: () => void;
  onOpen: OpenBook;
}) {
  const count = trip.observationCount ?? 0;
  const members = trip.memberCount ?? 1;
  const photos = t(count ? "trips.photoCount" : "trips.noPhotosYet", { count });
  const people = members > 1 ? t("trips.memberCount", { count: members }) : "";
  const label = [t("trips.volume", { index: volume }), trip.title, trip.dateSummary, trip.placeSummary, photos, people];
  const depth = Math.min(3.5, 1.05 + Math.log2(count + 1) * .29);

  return (
    <button
      type="button"
      tabIndex={select ? -1 : undefined}
      className={`journey-entry${featured ? " is-featured" : ""}${active ? " is-source" : ""}${selected ? " is-selected" : ""}`}
      style={{ "--book-depth": `${depth.toFixed(2)}cqw` } as CSSProperties}
      aria-label={label.filter(Boolean).join(" · ")}
      title={trip.title}
      onClick={event => {
        if (select) {
          select();
          return;
        }
        const cover = event.currentTarget.querySelector<HTMLElement>(".trip-cover-media");
        onOpen(trip, cover ?? event.currentTarget);
      }}
    >
      <BookCover trip={trip} volume={volume} pinned={pinned} eager={featured} />
      <span className="journey-meta">
        {trip.placeSummary && <span className="journey-place">{trip.placeSummary}</span>}
        <span className="journey-info">
          <span>{photos}</span>
          {people && <span className="journey-companions" title={people}><Icon name="users" />{members}</span>}
        </span>
        {featured && <span className="journey-open">{t("trips.open")}<Icon name="arrow-up-right" /></span>}
      </span>
    </button>
  );
}
