import { useEffect, type CSSProperties } from "react";
import { t } from "@biotrace/messages";
import { themeSlot, type SettleStageProps } from "../../themes/slots";
import { Engraving } from "./Engraving";
import { finish, gradeOf, usePaper } from "./paper";

type Props = SettleStageProps & {
  develop?: () => void;
  onTap?: (button: HTMLButtonElement) => void;
  onPhotoError?: () => void;
  reduced: boolean;
};

function Flecks({ count }: { count: number }) {
  return (
    <span className="flecks" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => {
        const angle = index * 2.39996;
        const left = Math.cos(angle);
        const top = Math.sin(angle);
        const edge = 1 / Math.max(Math.abs(left), Math.abs(top));
        const reach = 8 + index * 13 % 17;
        return <i key={index} style={{
          left: 50 + 48 * left * edge + "%",
          top: 50 + 48 * top * edge + "%",
          "--dx": reach * left + "cqw",
          "--dy": reach * top + "cqw",
          "--lag": (index * 73 % 280) + "ms",
          "--size": (index % 3 === 0 ? 3.4 : 1.1) + "cqw",
        } as CSSProperties} />;
      })}
    </span>
  );
}

export function PrintStage({ phase, photoUrl, name, scientific, mark, rarity, develop, onRevealed, reduced, onTap, onPhotoError }: Props) {
  const sealed = phase === "sealed";
  const handling = usePaper(reduced, sealed, () => develop?.(), onTap);
  const grade = sealed ? undefined : gradeOf(rarity);
  const { duration, motes } = finish[grade ?? "N"];
  const RankChip = themeSlot("raritySeal");
  const label = sealed ? t("settle.paperHint") : phase === "revealing"
    ? t("settle.opening")
    : [name, grade && t(`rarity.${grade}`), !reduced && t("settle.tiltHint")].filter(Boolean).join(" · ");

  useEffect(() => {
    if (phase !== "revealing") return;
    if (reduced) {
      onRevealed();
      return;
    }
    const guard = window.setTimeout(onRevealed, duration + 350);
    return () => window.clearTimeout(guard);
  }, [phase, reduced, onRevealed, duration]);

  return (
    <button
      type="button"
      {...handling}
      disabled={sealed && !develop}
      className={`bt-print ${phase} grade-${grade ?? "N"}${reduced ? " reduced" : ""}`}
      aria-label={label}
      onAnimationEnd={event => {
        if (event.animationName === "printLift" && phase === "revealing") onRevealed();
      }}
      style={{ "--duration": duration + "ms" } as CSSProperties}
    >
      <span className="sheet sheet-left" />
      <span className="sheet sheet-right" />
      <span className="paper-lift">
        <span className="paper-tilt">
          <span className="paper-face">
            <span className="paper-stock"/>
            <span className="foil-rim" />
            <span className="photo-well">
              <img className="exposure" src={photoUrl} draggable={false} alt="" onError={onPhotoError} />
              <span className="emulsion" />
              <span className="negative">
                <span className="registration" />
                <Engraving />
              </span>
              <span className="photo-light"/>
              <span className="varnish" />
              <span className="diffraction" />
              <span className="glitter" />
            </span>
            <span className="caption">
              <span className="species">
                <strong>{!sealed && name}</strong>
                <i>{!sealed && scientific !== name && scientific}</i>
              </span>
              <span className="imprint">
                <span>{mark?.when}</span>
                <span>{mark?.where}</span>
              </span>
              <span className="manufacturer">
                <span className="film-logo" />{t("app.name")}
              </span>
              <span className="barcode" />
              {grade && <RankChip rarity={grade} />}
            </span>
            <span className="paper-gloss"/>
          </span>
          {phase === "revealing" && <Flecks count={motes}/>}
        </span>
      </span>
    </button>
  );
}
