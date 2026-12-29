import { GradeMark } from "./common";
import type { ReactNode } from "react";
import type { Specimen } from "./data";
import "./detail.css";

type DetailProps = {
  item: Specimen;
  zoom: () => void;
  showSpecies: () => void;
  actions?: ReactNode;
  author?: string;
  cardLabel?: string;
};

function DetailSection({ title, rows }: { title: string; rows: [string, string][] }) {
  const entries = rows.filter(([, value]) => value.trim());
  if (!entries.length) return null;
  return (
    <section className="fa-detail-section">
      <h2>{title}</h2>
      <dl>
        {entries.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function Detail({ item, zoom, showSpecies, actions, author, cardLabel }: DetailProps) {
  return (
    <article className="fa-detail">
      <button className="fa-detail-photo" type="button" onClick={zoom}>
        <img src={item.photo} alt={`放大查看${item.name}原图`} width="720" height="720" />
        <span className="fa-detail-caption">
          <span className="fa-detail-place">
            <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20 10c0 5-5 9-8 12-3-3-8-7-8-12a8 8 0 1 1 16 0Z" />
              <circle cx="12" cy="10" r="2.7" />
            </svg>
            {item.place}
          </span>
          <time dateTime={item.date.replaceAll(".", "-")}>{item.date}</time>
          <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6" />
          </svg>
        </span>
      </button>
      <div className="fa-detail-copy">
        <header className="fa-detail-head">
          <div className="fa-detail-title">
            <h1>{item.name}</h1>
            <GradeMark grade={item.grade} />
          </div>
          <button type="button" className="fa-detail-species" onClick={showSpecies}>
            {cardLabel ?? "查看物种卡"}
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 19 19 5M6 5h13v13" />
            </svg>
          </button>
          <i lang="la">{item.scientific}</i>
        </header>
        <p className="fa-detail-lead">{item.blurb}</p>
        <DetailSection title="生态习性" rows={[
          ["生境", item.habitat],
          ["习性", item.habit],
          ["物候", item.season],
        ]} />
        <DetailSection title="观察记录" rows={[
          ["旅途", item.trip],
          ["拍摄者", author ?? ""],
          ["时间", [item.date, item.time].filter(Boolean).join("  ")],
          ["地点", item.place],
          ["分类", [item.order, item.family].filter(Boolean).join("  ›  ")],
          ["笔记", item.notes],
        ]} />
        {actions}
      </div>
    </article>
  );
}
