import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Glyph } from "../field-album/common";

const paths = {
  profile: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0",
  map: "M2 6l6-3 8 3 6-3v15l-6 3-8-3-6 3zm6-3v15m8-12v15",
  add: "M4 12h16M12 4v16",
  camera: "M3 7h4l2-3h6l2 3h4v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z",
  picture: "M3 4h18v16H3zM3 16l6-6 5 5 3-3 4 4M16 8h.1",
  chevron: "M9 5l7 7-7 7",
  share: "M7 20v-1a5 5 0 0 1 10 0v1M15 8a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM4 8v6m-3-3h6",
  pen: "M4 15 16 3l5 5L9 20l-6 1zM13 6l5 5",
  paw: "M5 17c0-2 4-7 7-7s7 5 7 7c0 5-5 2-7 2s-7 3-7-2ZM4 7a1.7 2 0 1 0 .01 0m5-4a1.6 2 0 1 0 .01 0m6 0a1.6 2 0 1 0 .01 0m5 4a1.7 2 0 1 0 .01 0",
};

export function SymbolIcon({ name, size = 20 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

export function Sheet({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const panel = ref.current!;
    panel.showModal();
    return () => panel.close();
  }, []);
  return (
    <dialog ref={ref} className="ft-sheet" aria-label={title} onCancel={close}
      onClick={event => { if (event.currentTarget === event.target) close(); }}>
      <div className="ft-sheet-inner">
        <header><h2>{title}</h2><button aria-label="关闭" onClick={close}><Glyph name="close"/></button></header>
        {children}
      </div>
    </dialog>
  );
}

export function Confirm({ action, text, close, accept }: {
  action: string; text: string; close: () => void; accept: () => void;
}) {
  return <Sheet title={action} close={close}>
    <p>{text}</p>
    <div className="ft-pair">
      <button className="btn secondary" onClick={close}>取消</button>
      <button className="btn danger" onClick={accept}>{action}</button>
    </div>
  </Sheet>;
}
