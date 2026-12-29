import { useEffect, useState } from "react";
import { t } from "@biotrace/messages";
import { prefersReducedMotion } from "../motion";
import type { SpeciesCoverProps } from "../themes/slots";
import { PrintStage } from "./clear-print/PrintStage";
import { FieldIcon } from "./FieldIcon";

export function PlainSpeciesCover({ photo, name, observationId, lifting, open, zoom }: SpeciesCoverProps) {
  return (
    <button
      type="button"
      className={`species-card-cover${lifting ? " is-lift-source" : ""}`}
      data-obs-id={observationId}
      onClick={event => observationId ? open(event.currentTarget) : zoom()}
    >
      <img src={photo} alt={name} />
    </button>
  );
}

export function FieldSpeciesCover({ name, scientific, rarity, photo, date, observationId, lifting, open, zoom }: SpeciesCoverProps) {
  const [reduced, setReduced] = useState(prefersReducedMotion);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => setReduced(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);

  if (failed) return <p className="muted">{t("common.loadFailed")}</p>;
  return (
    <figure className="field-specimen">
      <div className={`field-specimen-paper${lifting ? " is-lift-source" : ""}`} data-obs-id={observationId}>
        <PrintStage phase="open" name={name} scientific={scientific} rarity={rarity}
          photoUrl={photo} mark={{ when: date }} reduced={reduced} onRevealed={() => undefined}
          onPhotoError={() => setFailed(true)}
          onTap={button => {
            if (!observationId) zoom();
            else open(button.querySelector<HTMLElement>(".photo-well") ?? button);
          }} />
      </div>
      <figcaption>
        {!reduced && <span>{t("settle.tiltHint")}</span>}
        <button type="button" onClick={zoom}><FieldIcon name="zoom" size={16}/>{t("detail.zoom")}</button>
      </figcaption>
    </figure>
  );
}
