import { useId } from "react";

// A small ⓘ beside a label: hover it (or tab to it) to read a hint, so
// hints don't take room under every input.
export function InfoTip({ children }) {
  const id = useId();
  return (
    <span className="info-tip">
      {/* Not a <button>: inside a <label> that would be what the label's words click, not its switch or box. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the click is a backdrop or bubbled from buttons inside; keys work on those */}
      {/* biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout */}
      <span role="button" tabIndex={0} className="info-tip-button" aria-label="More about this" aria-describedby={id} onClick={(e) => e.preventDefault()}>
        i
      </span>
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
      {hint ? <InfoTip>{hint}</InfoTip> : null}
    </span>
  );
}
