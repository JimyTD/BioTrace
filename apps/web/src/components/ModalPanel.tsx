import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useBackClose } from "../androidBack";

type Props = {
  label: string;
  busy?: boolean;
  onCancel: () => void;
  children: ReactNode;
};

export function ModalPanel({ label, busy, onCancel, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  function dismiss() {
    if (!busy) onCancel();
  }
  useBackClose(dismiss, true, 50);

  useLayoutEffect(() => {
    const dialog = ref.current!;
    const viewport = window.visualViewport;
    function fit() {
      if (!viewport) return;
      dialog.style.top = `${viewport.offsetTop}px`;
      dialog.style.height = `${viewport.height}px`;
    }
    fit();
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    dialog.showModal();
    return () => {
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="modal-backdrop"
      aria-label={label}
      onCancel={event => {
        event.preventDefault();
        dismiss();
      }}
      onClick={event => {
        event.stopPropagation();
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <div className="modal-panel stack">{children}</div>
    </dialog>
  );
}
