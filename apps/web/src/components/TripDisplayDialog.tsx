import { useLayoutEffect, useRef, useState } from "react";
import { t } from "@biotrace/messages";
import { useBackClose } from "../androidBack";
import "./TripDisplayDialog.css";

type Props = {
  photos: string[];
  initial: { pinned: boolean; cover: string | null };
  onSave: (pinned: boolean, cover: string | null) => void;
  hint?: string;
  onDismiss: () => void;
};

export default function TripDisplayDialog({ initial, photos, onSave, hint, onDismiss }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(initial);
  const cover = draft.cover && photos.includes(draft.cover) ? draft.cover : null;
  useBackClose(onDismiss, true, 50);

  useLayoutEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
  }, []);

  return (
    <dialog
      className="modal-panel trip-display"
      ref={dialog}
      aria-labelledby="trip-display-title"
      onCancel={onDismiss}
      onClick={(event) => {
        if (event.target === event.currentTarget) onDismiss();
      }}
    >
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(draft.pinned, cover);
          onDismiss();
        }}
      >
        <h2 className="section-title" id="trip-display-title">{t("album.cover")}</h2>
        <label className="row">
          <input
            type="checkbox"
            checked={draft.pinned}
            onChange={(event) => setDraft({ ...draft, pinned: event.target.checked })}
          />
          <span>{t("album.showcase")}</span>
        </label>
        <p className="muted">{hint ?? t("album.displayLocal")}</p>
        <div className="trip-display-grid">
          <label>
            <input
              type="radio"
              name="cover"
              checked={cover === null}
              onChange={() => setDraft({ ...draft, cover: null })}
            />
            <span>{t("album.coverAuto")}</span>
          </label>
          {photos.map((photo, index) => (
            <label key={photo}>
              <input
                type="radio"
                name="cover"
                checked={cover === photo}
                onChange={() => setDraft({ ...draft, cover: photo })}
              />
              <img
                src={photo}
                loading="lazy"
                alt={t("album.coverPhoto", { index: index + 1 })}
              />
            </label>
          ))}
        </div>
        <div className="row trip-display-actions">
          <button type="button" className="btn secondary" onClick={onDismiss}>{t("common.cancel")}</button>
          <button type="submit" className="btn">{t("trips.saveMeta")}</button>
        </div>
      </form>
    </dialog>
  );
}
