import { t } from "@biotrace/messages";
import { Glyph, GradeMark } from "../field-album/common";
import type { Specimen } from "../field-album/data";
import "./pets.css";

type PetProps = {
  entries: Specimen[];
  activeId?: string;
  openPet: (id: string) => void;
  openPhoto: (id: string, visit: number) => void;
  zoom: (item: Specimen) => void;
};

function Paw() {
  return (
    <svg width="24" height="24" viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">
      <ellipse cx="11.5" cy="7.5" rx="3" ry="4.5" transform="rotate(-9 11.5 7.5)" />
      <ellipse cx="20.5" cy="7.5" rx="3" ry="4.5" transform="rotate(9 20.5 7.5)" />
      <ellipse cx="5" cy="14.5" rx="2.8" ry="4" transform="rotate(-24 5 14.5)" />
      <ellipse cx="27" cy="14.5" rx="2.8" ry="4" transform="rotate(24 27 14.5)" />
      <path d="M16 14c3.6 0 5.3 3.1 8 6.5 4.4 6-1.3 9.5-5.2 7.6-2.4-1-3.2-1-5.6 0-3.9 1.9-9.6-1.6-5.2-7.6C10.7 17.1 12.4 14 16 14Z" />
    </svg>
  );
}

function PetName({ item }: { item: Specimen }) {
  return (
    <span className="ft-pet-name">
      <strong>{item.name}</strong>
      <GradeMark grade={item.grade} />
      <i>{item.scientific}</i>
    </span>
  );
}

function PetCard({ item, openPhoto, zoom }: Pick<PetProps, "openPhoto" | "zoom"> & { item: Specimen }) {
  const records = item.occurrences;
  const first = records.at(-1);
  return (
    <article className="ft-pets ft-pet-card">
      <button type="button" className="ft-pet-print" onClick={() => zoom(item)} aria-label={"放大照片 · " + item.name}>
        <img src={item.photo} alt={item.name} />
        <span className="ft-pet-caption"><PetName item={item} /><Glyph name="expand" /></span>
      </button>
      <div className="ft-pet-tag">
        <Paw />{t("listTag.domesticated")}
        <small>{[item.order, item.family].filter(Boolean).join(" / ")}</small>
      </div>
      {item.blurb && <p>{item.blurb}</p>}
      {first && (
        <section>
          <h2>{t("collection.speciesSightings")}<small>{records.length} 次</small></h2>
          {records.map((record, visit) => (
            <button type="button" key={visit} className="ft-pet-visit" onClick={() => openPhoto(item.id, visit)}>
              <img src={record.photo} alt="" />
              <span>
                <strong>{record.place || record.trip}</strong>
                {record === first && <em>初遇</em>}
                <small>{record.date}{record.place && " · " + record.trip}</small>
              </span>
              <Glyph name="next" size={17} />
            </button>
          ))}
        </section>
      )}
    </article>
  );
}

export function Pets({ entries, activeId, openPet, openPhoto, zoom }: PetProps) {
  const active = entries.find(item => item.id === activeId);
  if (active) return <PetCard item={active} openPhoto={openPhoto} zoom={zoom} />;
  const total = entries.reduce((sum, item) => sum + item.occurrences.length, 0);
  return (
    <section className="ft-pets ft-pet-prints">
      <h2><Paw />{t("listTag.domesticated")}<small>{entries.length} 种 · 遇见 {total} 次</small></h2>
      {!entries.length && <p>{t("collection.petsEmpty")}</p>}
      {entries.map(item => {
        const portraits = Array.from(new Set([item.photo, ...item.occurrences.map(record => record.photo)])).slice(0, 2);
        return (
          <button type="button" className="ft-pet-print" key={item.id} onClick={() => openPet(item.id)}>
            <span className="ft-pet-pair">
              {portraits.map(source => <img src={source} key={source} alt="" />)}
            </span>
            <span className="ft-pet-caption">
              <PetName item={item} />
              <small>{t("collection.petsSightingCount", { count: item.occurrences.length })}</small>
              <Glyph name="next" size={17} />
            </span>
          </button>
        );
      })}
    </section>
  );
}
