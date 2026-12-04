import type { ReactNode } from "react";

/** One settings row: name on the left, the control on the right, description below name. */
export function Zeile({ name, hilfe, children }: { name: string; hilfe?: string; children: ReactNode }) {
  return (
    <div className="einstellung">
      <div className="einstellung-text">
        <span className="einstellung-name">{name}</span>
        {hilfe && <span className="einstellung-beschreibung">{hilfe}</span>}
      </div>
      <div className="einstellung-wert">{children}</div>
    </div>
  );
}
