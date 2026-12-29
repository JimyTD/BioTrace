import { useLayoutEffect, useRef, useState } from "react";
import type { Specimen } from "./data";
import { Glyph } from "./common";

export function Viewer({ item, close }: { item: Specimen; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [magnified, setMagnified] = useState(false);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog className="fa-viewer" ref={dialog} aria-label={item.name} onCancel={close}>
      <div className="fa-viewer-bar">
        <strong>{item.name}</strong>
        <button onClick={close} aria-label="关闭大图"><Glyph name="close" /></button>
      </div>
      <div className="fa-photo-viewport">
        <button className={magnified ? "is-large" : ""} aria-label={magnified ? "缩小照片" : "放大照片"}
          onClick={() => setMagnified(!magnified)}>
          <img src={item.photo} alt={item.name} />
        </button>
      </div>
      <p>{item.date} · {item.place}</p>
    </dialog>
  );
}
