import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Marker, type Map as MapView } from "maplibre-gl";
import { t } from "@biotrace/messages";
import type { Observation } from "../api";

type Cluster = { left: number; top: number; members: Observation[] };

export function visibleGroups(map: MapView, observations: Observation[]) {
  const grid = new Map<string, Cluster>();
  const size = 54;
  const { clientWidth, clientHeight } = map.getContainer();
  const centre = map.getCenter().lng;
  for (const observation of observations) {
    const longitude = observation.lng! + 360 * Math.round((centre - observation.lng!) / 360);
    const point = map.project([longitude, observation.lat!]);
    if (point.x < 0 || point.x > clientWidth || point.y < 0 || point.y > clientHeight) continue;
    const col = Math.floor(point.x / size);
    const row = Math.floor(point.y / size);
    let group: Cluster | undefined;
    for (let left = col - 1; left <= col + 1 && !group; left++) {
      for (let top = row - 1; top <= row + 1; top++) {
        const other = grid.get(`${left}:${top}`);
        if (other && Math.abs(other.left - point.x) < size && Math.abs(other.top - point.y) < size) {
          group = other;
          break;
        }
      }
    }
    if (group) group.members.push(observation);
    else grid.set(`${col}:${row}`, { left: point.x, top: point.y, members: [observation] });
  }
  return Array.from(grid.values(), group => group.members);
}

type Props = {
  map: MapView;
  members: Observation[];
  photoMode: boolean;
  selected: Observation | null;
  title: (observation: Observation) => string;
  select: (observation: Observation) => void;
};

export function MapMarker({ map, members, photoMode, selected, title, select }: Props) {
  const [marker] = useState(() => new Marker({
    element: document.createElement("button"),
    anchor: photoMode ? "bottom" : "center",
  }));
  const button = marker.getElement() as HTMLButtonElement;
  const index = selected ? members.indexOf(selected) : -1;
  const current = members[Math.max(0, index)];
  const pending = current.status === "pending_settle";

  useLayoutEffect(() => {
    button.type = "button";
    button.classList.add(photoMode ? "field-map-marker" : "map-dot");
    marker.setLngLat([current.lng!, current.lat!]).addTo(map);
    return () => { marker.remove(); };
  }, [button, marker, map, photoMode, current]);

  useEffect(() => {
    button.dataset.obsId = current.id;
    button.classList.toggle("is-selected", index >= 0);
    button.setAttribute("aria-pressed", String(index >= 0));
    button.setAttribute("aria-label", [title(current), current.locationLabel, members.length > 1 &&
      t("trips.photoCount", { count: members.length })].filter(Boolean).join(" · "));
    button.onclick = event => {
      event.stopPropagation();
      select(members[(index + 1) % members.length]);
    };
    return () => { button.onclick = null; };
  }, [button, current, index, members, select, title]);

  if (!photoMode) return null;
  return createPortal(
    <>
      <span>
        {pending ? "✦" : <img src={current.displayUrl} alt="" draggable={false} decoding="async" loading="lazy" />}
      </span>
      {members.length > 1 && <b>{members.length}</b>}
    </>,
    button,
  );
}
