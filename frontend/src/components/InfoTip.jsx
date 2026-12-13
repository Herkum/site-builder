import { useId } from "react";

// A small ⓘ beside a label: hover it (or tab to it) to read a hint, so
// hints don't take room under every input.
export function InfoTip({ children }) {
  const id = useId();
  return (
    <span className="info-tip">
      <button type="button" className="info-tip-button" aria-label="More about this" aria-describedby={id}>
        i
      </button>
      <span className="info-tip-text" role="tooltip" id={id}>
        {children}
      </span>
    </span>
  );
}

// A field's label with its hint as a tooltip (no tooltip without a hint).
export function TipLabel({ hint, children }) {
  return (
    <span className="label-with-tip">
      <span>{children}</span>
      {hint && <InfoTip>{hint}</InfoTip>}
    </span>
  );
}
