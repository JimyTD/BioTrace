import { useEffect, useState } from "react";
import { t } from "@biotrace/messages";
import type { SettleStageProps } from "../themes/slots";
import { prefersReducedMotion } from "../motion";
import { PrintStage } from "./clear-print/PrintStage";
import { LeafShadow } from "./clear-print/Engraving";
import { SoundIcon, ApertureIcon } from "./clear-print/Icons";
import { finish, gradeOf } from "./clear-print/paper";
import { playFeedback, stopFeedback } from "./clear-print/feedback";

const SOUND_KEY = "bt_print_sound";

function soundEnabled() {
  try {
    return localStorage.getItem(SOUND_KEY) !== "off";
  } catch {
    return true;
  }
}

export function ClearRevealStage(props: SettleStageProps) {
  const { phase, openAction, rarity } = props;
  const [sound, setSound] = useState(soundEnabled);
  const [reduced, setReduced] = useState(prefersReducedMotion);

  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => setReduced(media.matches);
    media.addEventListener("change", change);
    return () => {
      media.removeEventListener("change", change);
      stopFeedback();
    };
  }, []);

  function toggleSound() {
    if (sound) stopFeedback();
    setSound(!sound);
    try {
      localStorage.setItem(SOUND_KEY, sound ? "off" : "on");
    } catch {
      return;
    }
  }

  function develop() {
    if (!openAction?.onOpen || phase !== "sealed") return;
    if (sound) playFeedback(reduced ? undefined : finish[gradeOf(rarity) ?? "N"].duration * .85);
    openAction.onOpen();
  }

  return (
    <div className="print-studio">
      <div className="print-light" aria-hidden="true"><LeafShadow /><LeafShadow /></div>
      <button type="button" className="print-sound" aria-label={t("settle.sound")} aria-pressed={sound} onClick={toggleSound}>
        <SoundIcon enabled={sound} />
      </button>
      <div className="print-holder">
        <PrintStage {...props} develop={openAction?.onOpen && develop} reduced={reduced} />
      </div>
      {openAction && (
        <div className="settle-actions">
          {openAction.onOpen && <span className="print-cue">{t("settle.paperHint")}</span>}
          <button className="btn" type="button" disabled={!openAction.onOpen} onClick={develop}>
            <ApertureIcon />
            {openAction.onOpen ? t("settle.develop") : openAction.label}
          </button>
        </div>
      )}
      {phase === "open" && !reduced && <span className="print-cue">{t("settle.tiltHint")}</span>}
    </div>
  );
}
