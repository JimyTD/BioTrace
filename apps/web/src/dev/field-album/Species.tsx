import { t } from "@biotrace/messages";
import { PrintStage } from "../../components/clear-print/PrintStage";
import type { Specimen } from "./data";
import "./species.css";

type Props = {
  item: Specimen;
  showDetail: (occurrence: number) => void;
  zoom: () => void;
  reduced: boolean;
};

export function Species({ item, showDetail, zoom, reduced }: Props) {
  const encounters = item.occurrences
    .map((record, index) => ({ ...record, index, year: record.date.slice(0, 4) }))
    .sort((left, right) => right.date.localeCompare(left.date) || right.time.localeCompare(left.time));
  return (
    <article className="fa-species" aria-label={item.name}>
      <figure className="fa-species-plate">
        <div className="fa-species-print">
          <PrintStage
            key={item.id}
            phase="open"
            name={item.name}
            scientific={item.scientific}
            rarity={item.grade}
            photoUrl={item.photo}
            mark={{ when: item.date, where: item.place }}
            reduced={reduced}
            onRevealed={() => undefined}
          />
        </div>
        <figcaption>
          {!reduced && <span>{t("settle.tiltHint")}</span>}
          <button type="button" onClick={zoom}>
            <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
              <circle cx="8.5" cy="8.5" r="6" />
              <path d="M13 13l4.5 4.5M8.5 6v5M6 8.5h5" />
            </svg>
            放大照片
          </button>
        </figcaption>
      </figure>
      <section className="fa-species-profile">
        <h2>{item.order}{item.family && <><span aria-hidden="true"> / </span>{item.family}</>}</h2>
        <p>{item.blurb}</p>
      </section>
      {encounters.length > 0 && (
        <section className="fa-species-history">
          <h2>{t("collection.speciesSightings")}<small>{encounters.length} 次</small></h2>
          <ol>
            {encounters.map((record, position) => (
              <li key={record.index}>
                {record.year !== encounters[position - 1]?.year && (
                  <div className="fa-species-year">{record.year}</div>
                )}
                <button type="button" onClick={() => showDetail(record.index)}>
                  <time dateTime={record.date.replaceAll(".", "-")}>
                    {record.date.slice(5)}
                    <small>{record.time}</small>
                  </time>
                  <span>
                    <strong>{record.place}</strong>
                    {position === encounters.length - 1 && <em>初遇</em>}
                    <small>{record.trip}</small>
                  </span>
                  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                    <path d="m6 3 5 5-5 5" />
                  </svg>
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}
    </article>
  );
}
