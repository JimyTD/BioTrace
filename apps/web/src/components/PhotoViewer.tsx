import { useLayoutEffect, useRef, useState } from "react";
import { t } from "@biotrace/messages";
import { useBackClose } from "../androidBack";
import { FieldIcon } from "./FieldIcon";

type Props = {
  src: string;
  fallback?: string;
  name: string;
  caption?: string;
  close: () => void;
};

export function PhotoViewer({ src, fallback, name, caption, close }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [large, setLarge] = useState(false);
  const [failed, setFailed] = useState(false);
  useBackClose(close, true, 50);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog className="photo-viewer" ref={ref} aria-label={name} onCancel={close}>
      <header>
        <strong>{name}</strong>
        <button type="button" onClick={close} aria-label={t("common.close")}><FieldIcon name="close" /></button>
      </header>
      <div className="photo-viewport">
        {failed ? <p>{t("common.loadFailed")}</p> : (
          <button className={large ? "is-large" : ""} type="button"
            aria-label={t(large ? "detail.shrink" : "detail.zoom")} onClick={() => setLarge(!large)}>
            <img src={src} alt={name} onError={event => {
              if (fallback && event.currentTarget.getAttribute("src") !== fallback) event.currentTarget.src = fallback;
              else setFailed(true);
            }} />
          </button>
        )}
      </div>
      {caption && <p>{caption}</p>}
    </dialog>
  );
}
