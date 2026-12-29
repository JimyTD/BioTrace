import { memo, useRef, useState, type PointerEvent } from "react";
import { t } from "@biotrace/messages";
import type { FieldPhoto } from "./model";
import "./atlas.css";

type Props = {
  photos: FieldPhoto[];
  focusId?: string;
  editing?: boolean;
  openPhoto: (photo: FieldPhoto) => void;
  openTrip: (id: string) => void;
  save: (id: string, lat: number, lng: number, place: string) => void;
  cancel: () => void;
};

type Point = { left: number; top: number };
type View = Point & { scale: number };
const centre = { left: 200, top: 360 };
const landmarks = [
  { left: 93, top: 124, name: "松风岭" },
  { left: 289, top: 195, name: "石桥" },
  { left: 142, top: 264, name: "林荫坡道" },
  { left: 40, top: 352, name: "溪谷步道" },
  { left: 203, top: 383, name: "林间小径" },
  { left: 311, top: 457, name: "山脚水塘" },
  { left: 133, top: 540, name: "山脚林缘" },
  { left: 277, top: 622, name: "芦苇荡" },
  { left: 9, top: 680, name: "竹林" },
  { left: 456, top: 290, name: "观鸟台" },
  { left: 417, top: 583, name: "湖畔栈道" },
];
const distance = (first: Point, second: Point) => Math.hypot(first.left - second.left, first.top - second.top);
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const locate = (point: Point) => landmarks.reduce((best, spot) =>
  distance(point, spot) < distance(point, best) ? spot : best,
).name;

function project(photo?: FieldPhoto): Point | null {
  if (photo?.lat == null || photo.lng == null || !Number.isFinite(photo.lat) || !Number.isFinite(photo.lng)) return null;
  return { left: centre.left + (photo.lng - 120.12) * 8600, top: centre.top - (photo.lat - 30.26) * 10000 };
}

function title(photo: FieldPhoto) {
  if (photo.status === "pending") return "待揭晓";
  if (photo.status === "analyzing") return t("status.analyzing");
  if (photo.status === "failed") return t("status.failed");
  return photo.name || t("map.observationFallback");
}

const stream = "M465 -850 C84 -564 574 -210 347 22 S342 165 255 242 S174 302 190 332 S312 296 325 469 S172 593 268 746 S180 1000 380 1680";
const lake = "M312 388 C352 389 334 421 382 423 S455 482 396 478 S374 513 344 501 S319 554 278 534 S290 504 260 488 S217 454 254 439 S243 423 284 419 S281 382 312 388Z";
const route = "M-40 -800C-18 -235 414 -143 273 52S402 149 255 212S260 303 167 323S76 444 140 476S167 585 52 648S226 794 72 1580";
const trail = "M-410 151Q-25 446 112 270T234 233M143 331C190 388 164 407 231 399S303 344 356 384S502 505 399 523S298 589 214 536L150 505M-70 600Q49 425 138 477M217 536Q162 640 317 705T617 682";

function contour(radius: number) {
  const points = Array.from({ length: 100 }, (_, step) => {
    const theta = step * Math.PI / 50;
    const span = radius * (1 + .13 * Math.sin(3 * theta) + .07 * Math.cos(5 * theta + radius / 100) + .025 * Math.sin(9 * theta));
    return `${(Math.cos(theta) * span).toFixed(1)},${(Math.sin(theta) * span).toFixed(1)}`;
  });
  return "M" + points.join(" ") + "Z";
}

const Landscape = memo(function Landscape() {
  return (
    <svg className="ft-atlas-land" viewBox="-1000 -840 2400 2400" aria-hidden="true">
      <defs>
        <pattern id="ft-forest" width="57" height="53" patternUnits="userSpaceOnUse">
          <path d="M10 15l3 -6 3 6zM13 15v2M40 41l3 -6 3 6zM43 41v2" fill="none" stroke="var(--fa-green)" strokeWidth=".7" opacity=".31" />
        </pattern>
        <pattern id="ft-water" width="39" height="14" patternUnits="userSpaceOnUse">
          <path d="M1 3h11M19 9h15" fill="none" stroke="var(--fa-paper)" opacity=".52"/>
        </pattern>
        <g id="ft-mountain" stroke="var(--ft-contour)" strokeWidth=".75">
          {Array.from({ length: 16 }, (_, index) => (
            <path key={index} d={contour(200 - index * 12)} fill={index % 4 ? "none" : "var(--ft-grove)"} />
          ))}
          <path d={contour(169)} fill="url(#ft-forest)" />
        </g>
      </defs>
      <path fill="var(--ft-land)" d="M-1000 -840H1400V1560H-1000Z"/>
      <path fill="var(--ft-meadow)" d="M-410 211C-253 -338 293 -445 382 -7S-66 486 251 551S611 999 55 850S-121 535 -410 211Z"/>
      <use href="#ft-mountain" transform="translate(34 99) rotate(-32) scale(1.12 1.37)"/>
      <use href="#ft-mountain" transform="translate(488 237) rotate(54) scale(1.17 .94)"/>
      <use href="#ft-mountain" transform="translate(-91 475) rotate(128) scale(1.37 .95)"/>
      <use href="#ft-mountain" transform="translate(409 861) rotate(202) scale(1.43 1.18)"/>
      <use href="#ft-mountain" transform="translate(-50 940) scale(1.1 1.18)"/>
      <use href="#ft-mountain" transform="translate(255 -277) scale(1.23 .92)"/>
      <g fill="none" stroke="var(--ft-river)" strokeLinecap="round">
        <path d="M-620 225C-203 174 -35 444 96 338S108 357 191 332M615 921Q388 856 376 673T341 486" strokeWidth="3"/>
        <path d={stream} strokeWidth="15" opacity=".36"/>
        <path d={stream} strokeWidth="8"/>
      </g>
      <path d={lake} fill="none" stroke="var(--ft-river)" strokeWidth="10" opacity=".4" />
      <path d={lake} fill="var(--ft-river)" />
      <path d={lake} fill="url(#ft-water)" />
      <g fill="none" strokeLinecap="round">
        <path d={route} stroke="var(--ft-path)" strokeWidth="8"/>
        <path d={route} stroke="var(--fa-paper)" strokeWidth="5"/>
        <path d={trail} stroke="var(--fa-paper)" strokeWidth="3.5"/>
        <path d={trail} stroke="var(--ft-path)" strokeWidth="1.4" strokeDasharray="3 5"/>
      </g>
    </svg>
  );
});

function markersAt(point: Point, view: View) {
  return {
    left: `calc(50% + ${(point.left - view.left) * view.scale}px)`,
    top: `calc(50% + ${(point.top - view.top) * view.scale}px)`,
  };
}

function stackPhotos(photos: FieldPhoto[], scale: number) {
  const groups: { anchor: Point; members: FieldPhoto[] }[] = [];
  for (const photo of photos) {
    const point = project(photo);
    if (!point) continue;
    const match = groups.find(group => distance(point, group.anchor) * scale < 48);
    if (match) match.members.push(photo);
    else groups.push({ anchor: point, members: [photo] });
  }
  return groups;
}

function pan(view: View, start: Point, end: Point, factor = 1) {
  const scale = clamp(view.scale * factor, .75, 4);
  return {
    left: clamp(view.left + start.left / view.scale - end.left / scale, -125, 525),
    top: clamp(view.top + start.top / view.scale - end.top / scale, -30, 750),
    scale,
  };
}

const origin = { left: 0, top: 0 };

export function Atlas(props: Props) {
  return <Survey key={`${props.focusId}-${props.editing}`} {...props} />;
}

function Survey({ photos, focusId, editing, openPhoto, openTrip, save, cancel }: Props) {
  const subject = photos.find(photo => photo.uid === focusId);
  const initial = project(subject);
  const [view, setView] = useState<View>({ ...(initial ?? centre), scale: editing ? 1.65 : 1.2 });
  const [selectedId, setSelectedId] = useState(focusId);
  const selected = photos.find(photo => photo.uid === selectedId);
  const missing = photos.filter(photo => !project(photo));
  const points = useRef(new Map<number, Point>());
  const tap = useRef<Point | null>(null);
  const latitude = +(30.26 - (view.top - centre.top) / 10000).toFixed(5);
  const longitude = +(120.12 + (view.left - centre.left) / 8600).toFixed(5);
  const place = initial && distance(initial, view) < .1 && subject?.place ? subject.place : locate(view);
  const total = photos.length - missing.length;

  function relative(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { left: event.clientX - bounds.left - bounds.width / 2, top: event.clientY - bounds.top - bounds.height / 2 };
  }

  function press(event: PointerEvent<HTMLDivElement>) {
    if (event.button || points.current.size >= 2) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = relative(event);
    tap.current = points.current.size ? null : point;
    points.current.set(event.pointerId, point);
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const start = points.current.get(event.pointerId);
    if (!start) return;
    const end = relative(event);
    if (tap.current && distance(end, tap.current) > 5) tap.current = null;
    points.current.set(event.pointerId, end);
    const fixed = Array.from(points.current.values()).find(point => point !== end);
    if (fixed) {
      const factor = distance(end, fixed) / Math.max(1, distance(start, fixed));
      setView(current => pan(current, fixed, fixed, factor));
    } else {
      setView(current => pan(current, start, end));
    }
  }

  function release(event: PointerEvent<HTMLDivElement>) {
    if (!points.current.delete(event.pointerId)) return;
    if (event.type === "pointerup" && tap.current) {
      const target = relative(event);
      if (editing) setView(current => pan(current, target, origin));
      else setSelectedId(undefined);
    }
    tap.current = null;
  }

  function select(photo: FieldPhoto) {
    setSelectedId(photo.uid);
    const point = project(photo);
    if (point) setView(current => ({ ...point, scale: current.scale }));
  }

  function zoom(factor: number) {
    setView(current => pan(current, origin, origin, factor));
  }

  return (
    <section className={`ft-atlas${editing ? " is-editing" : ""}`} aria-label="示意地图">
      <div className="ft-atlas-chart">
        <div className="ft-atlas-pan" onPointerDown={press} onPointerMove={move}
          onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
          role="group" tabIndex={0} aria-label="方向键移动地图，加减键缩放"
          onKeyDown={event => {
            const step = event.shiftKey ? 4 : 24;
            const shifts: Record<string, Point> = {
              ArrowUp: { left: 0, top: -step }, ArrowDown: { left: 0, top: step },
              ArrowLeft: { left: -step, top: 0 }, ArrowRight: { left: step, top: 0 },
            };
            const target = shifts[event.key];
            if (target) setView(current => pan(current, target, origin));
            else if (event.key === "+" || event.key === "=") zoom(1.4);
            else if (event.key === "-") zoom(1 / 1.4);
            else return;
            event.preventDefault();
          }}
          onWheel={event => zoom(event.deltaY < 0 ? 1.12 : 1 / 1.12)}>
          <div className="ft-atlas-terrain" style={{ ...markersAt(centre, view), transform: `translate(-50%, -50%) scale(${view.scale})` }}>
            <Landscape />
          </div>
          {landmarks.map(spot => (
            <span key={spot.name} className="ft-atlas-landmark" style={markersAt(spot, view)}>{spot.name}</span>
          ))}
        </div>
        {editing ? (
          <div className="ft-atlas-reticle" aria-hidden="true"><span /></div>
        ) : stackPhotos(photos, view.scale).map(({ members }) => {
          const index = members.findIndex(photo => photo.uid === selectedId);
          const photo = members[Math.max(0, index)];
          return (
            <button type="button" className="ft-atlas-pin" style={markersAt(project(photo)!, view)}
              key={members[0].uid} aria-pressed={index >= 0}
              onClick={() => select(members[(index + 1) % members.length])}
              aria-label={`${title(photo)} · ${photo.place} · ${photo.date} · ${members.length} 张`}>
              <span><img src={photo.photo} draggable={false} className={photo.status} alt=""/></span>
              {members.length > 1 && <b>{members.length}</b>}
            </button>
          );
        })}
        <div className="ft-atlas-badge">
          <svg width="18" height="24" viewBox="0 0 18 24" fill="currentColor" aria-hidden="true">
            <path d="M9 1 16 22 9 17 2 22Z" fill="none" stroke="currentColor" strokeLinejoin="round"/>
            <path d="M9 1 9 17 2 22Z"/>
          </svg>
          <div><strong>示意地图</strong>{!editing && <small>{total} 个落点</small>}</div>
        </div>
        {!editing && missing.length > 0 && (
          <button className="ft-atlas-missing" type="button" onClick={() => {
            const index = missing.findIndex(photo => photo.uid === selectedId);
            select(missing[(index + 1) % missing.length]);
          }}>{missing.length} 张未定位</button>
        )}
        <div className="ft-atlas-tools">
          <button type="button" aria-label="放大地图" disabled={view.scale >= 4} onClick={() => zoom(1.4)}>+</button>
          <button type="button" aria-label="缩小地图" disabled={view.scale <= .75} onClick={() => zoom(1 / 1.4)}>−</button>
          <button type="button" aria-label="复位地图" onClick={() => {
            setView({ ...(editing && initial ? initial : centre), scale: editing ? 1.65 : 1.2 });
            setSelectedId(undefined);
          }}>
            <svg width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.6" aria-hidden="true">
              <circle cx="12" cy="12" r="7"/><path d="M12 1v6m0 10v6M1 12h6m10 0h6"/>
            </svg>
          </button>
        </div>
      </div>
      {editing ? (
        <div className="ft-atlas-editor">
          {subject ? (
            <>
              <strong>{place}</strong>
              <small>{latitude.toFixed(5)}° N · {longitude.toFixed(5)}° E</small>
              <p>轻点地图或拖动对准标记，仅保存到演示中。</p>
            </>
          ) : <p>找不到这张照片。</p>}
          <div>
            <button type="button" onClick={cancel}>{t("common.cancel")}</button>
            {subject && <button type="button" onClick={() => save(subject.uid, latitude, longitude, place)}>确认位置</button>}
          </div>
        </div>
      ) : selected ? (
        <div className="ft-atlas-selection">
          <button className="ft-atlas-clear" type="button" aria-label="取消选中" onClick={() => setSelectedId(undefined)}>×</button>
          <button type="button" className="ft-atlas-observation" onClick={() => openPhoto(selected)}>
            <span><img className={selected.status} src={selected.photo} alt="" /></span>
            <div>
              <strong>{title(selected)} <span>›</span></strong>
              <small>{project(selected) ? selected.place : "未定位"}</small>
              <small>{selected.date} · {selected.time}</small>
            </div>
          </button>
          <div className="ft-atlas-links">
            <button type="button" onClick={() => openTrip(selected.tripId)}>{selected.trip} ›</button>
            {photos.length > 1 && (
              <button type="button" onClick={() => select(photos[(photos.indexOf(selected) + 1) % photos.length])}>
                {t("collection.reelNext")} →
              </button>
            )}
          </div>
        </div>
      ) : total === 0 && <p className="ft-atlas-empty">{t("map.empty")}</p>}
    </section>
  );
}
