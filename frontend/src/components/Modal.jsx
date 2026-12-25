import { useEffect, useRef } from "react";

// Native <dialog> rather than alert()/confirm(): those block the whole tab,
// including for browser automation.
// `className` adds to the dialog's own (e.g. a fixed size for tabbed forms).
// `busy`: while saving, Escape and backdrop clicks don't close it.
export function Modal({ title, children, onClose, footer, wide = false, className = "", busy = false }) {
  const ref = useRef(null);
  // A backdrop click closes it only if the press started there too: dragging
  // out of a text box (selecting text) ends on the backdrop but isn't one.
  const pressedOnBackdrop = useRef(false);

  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className={["modal", wide && "modal-wide", className].filter(Boolean).join(" ")}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onMouseDown={(e) => {
        pressedOnBackdrop.current = e.target === ref.current;
      }}
      onClick={(e) => {
        if (e.target === ref.current && pressedOnBackdrop.current && !busy) onClose();
        pressedOnBackdrop.current = false;
      }}
    >
      <div className="modal-body">
        <h2>{title}</h2>
        {children}
      </div>
      {footer && <div className="modal-footer">{footer}</div>}
    </dialog>
  );
}

export function ConfirmModal({ title, message, confirmLabel = "Delete", busy, error, onConfirm, onClose }) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn btn-danger" onClick={onConfirm} disabled={busy}>
            {busy ? "Working…" : confirmLabel}
          </button>
        </>
      }
    >
      <p>{message}</p>
      {error && <p className="error-text">{error}</p>}
    </Modal>
  );
}
