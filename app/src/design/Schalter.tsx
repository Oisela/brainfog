import type { ReactNode } from "react";

interface Props {
  an: boolean;
  onWechsel: (an: boolean) => void;
  disabled?: boolean;
  children: ReactNode;
}

/**
 * An on/off setting as a real switch: a track with a knob, the label beside it. The state is in
 * the knob position (readable without color) and in `aria-checked` for screen readers, so the
 * label never needs a trailing "ja/nein" that changes its width.
 */
export function Schalter({ an, onWechsel, disabled, children }: Props) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={an}
      className="schalter"
      disabled={disabled}
      onClick={() => onWechsel(!an)}
    >
      <span className="schalter-bahn" aria-hidden="true">
        <span className="schalter-knopf" />
      </span>
      <span className="schalter-text">{children}</span>
    </button>
  );
}
