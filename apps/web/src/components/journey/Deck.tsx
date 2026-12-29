import { useRef, type CSSProperties, type PointerEvent } from "react";
import { Entry, Icon, type BookProps, type OpenBook } from "./Book";
import { t } from "@biotrace/messages";

type Props = {
  books: BookProps[];
  position: number;
  move: (step: number) => void;
  opened: boolean;
  onOpen: OpenBook;
};

type Drag = {
  id: number;
  origin: number;
  started: number;
  distance: number;
};

export function bookIndex(position: number, length: number) {
  return ((position % length) + length) % length;
}

export function Deck({ books, position, move, opened, onOpen }: Props) {
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const count = books.length;
  const index = bookIndex(position, count);
  const offsets = count === 1 ? [0] : [-2, -1, 0, 1, 2];

  function start(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || opened) return;
    suppressClick.current = false;
    if (count === 1) return;
    const button = (event.target as HTMLElement).closest("button");
    (button ?? event.currentTarget).setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, origin: event.clientX, started: event.timeStamp, distance: 0 };
  }

  function pull(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    gesture.distance = event.clientX - gesture.origin;
    if (Math.abs(gesture.distance) < 6 && !suppressClick.current) return;
    suppressClick.current = true;
    event.currentTarget.classList.add("is-dragging");
    const progress = gesture.distance / event.currentTarget.clientWidth;
    event.currentTarget.style.setProperty("--slide", String(Math.max(-1, Math.min(1, progress))));
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    drag.current = null;
    event.currentTarget.classList.remove("is-dragging");
    event.currentTarget.style.removeProperty("--slide");
    if (event.type !== "pointerup" || !suppressClick.current) return;
    const threshold = event.timeStamp - gesture.started < 260 ? 20 : event.currentTarget.clientWidth * .22;
    if (Math.abs(gesture.distance) >= threshold) move(gesture.distance < 0 ? 1 : -1);
  }

  return (
    <div className="journey-deck" role="group" aria-label={t("trips.browse")}
      onKeyDown={event => {
        if (count < 2 || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
        event.preventDefault();
        move(event.key === "ArrowLeft" ? -1 : 1);
        if ((event.target as HTMLElement).closest(".journey-slot")) {
          const parent = event.currentTarget;
          requestAnimationFrame(() => parent.querySelector<HTMLButtonElement>(".is-center button")?.focus({ preventScroll: true }));
        }
      }}>
      <div className="journey-wheel"
        onPointerDown={start} onPointerMove={pull} onPointerUp={finish}
        onPointerCancel={finish} onLostPointerCapture={finish}
        onDragStart={event => event.preventDefault()}
        onClickCapture={event => {
          if (suppressClick.current && event.detail !== 0) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}>
        {offsets.map(offset => {
          const book = books[bookIndex(position + offset, count)];
          return (
            <div key={position + offset} style={{ "--offset": offset } as CSSProperties}
              className={`journey-slot${offset === 0 ? " is-center" : ""}`}
              aria-hidden={offset !== 0} inert={Math.abs(offset) > 1}>
              <Entry {...book} active={opened && offset === 0} onOpen={onOpen} featured
                select={offset === 0 ? undefined : () => move(offset)} />
            </div>
          );
        })}
      </div>
      {count > 1 && (
        <div className="journey-pager">
          <button type="button" aria-label={t("trips.previous")} onClick={() => move(-1)}><Icon name="arrow-left" /></button>
          <span className="journey-counter" aria-live="polite" aria-atomic="true">
            <strong>{String(index + 1).padStart(2, "0")}</strong>
            <span className="journey-meter"><span style={{ width: (index + 1) / count * 100 + "%" }} /></span>
            <span>{String(count).padStart(2, "0")}</span>
            <span className="journey-announcement">{books[index].trip.title}</span>
          </span>
          <button type="button" aria-label={t("trips.next")} onClick={() => move(1)}><Icon name="arrow-left" /></button>
        </div>
      )}
    </div>
  );
}
