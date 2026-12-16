import { useEffect, useRef, useState } from "react";
import { SymbolBild } from "../design/SymbolBild";
import "./verlauf-knopf.css";

export interface VerlaufEintrag {
  id: string;
  titel: string;
  wann: string;
}

export interface VerlaufKnopfProps {
  eintraege: readonly VerlaufEintrag[];
  waehle: (id: string) => void;
}

/**
 * The tutor's history on demand: one button on the tutor bar opens the list, no column of its own
 * (Alessio, 16. 12.). Esc or a click beside it closes.
 */
export function VerlaufKnopf({ eintraege, waehle }: VerlaufKnopfProps) {
  const [offen, setOffen] = useState(false);
  const huelle = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!offen) return;
    const daneben = (e: PointerEvent) => {
      if (!huelle.current?.contains(e.target as Node)) setOffen(false);
    };
    const taste = (e: KeyboardEvent) => e.key === "Escape" && setOffen(false);
    document.addEventListener("pointerdown", daneben, true);
    document.addEventListener("keydown", taste);
    return () => {
      document.removeEventListener("pointerdown", daneben, true);
      document.removeEventListener("keydown", taste);
    };
  }, [offen]);
  return (
    <div className="verlauf-knopf" ref={huelle}>
      <button type="button" aria-expanded={offen} aria-label="Verlauf" onClick={() => setOffen((o) => !o)}>
        <SymbolBild name="uhr" />
        Verlauf
      </button>
      {offen && (
        <div className="menue verlauf-liste" role="menu" aria-label="Verlauf">
          {eintraege.map((v) => (
            <button
              key={v.id}
              type="button"
              role="menuitem"
              onClick={() => {
                setOffen(false);
                waehle(v.id);
              }}
            >
              <span className="verlauf-titel">{v.titel}</span>
              <span className="verlauf-wann">{v.wann}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
