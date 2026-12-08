import { useSyncExternalStore } from "react";
import { spiel } from "../dev/spiel/spiel";
import "./cortex-kacheln.css";

export interface CortexKachel {
  name: string;
  /** "3 von 9 Themen sicher" */
  stand: string;
  geplant: string;
  /** Where its material comes from. */
  aus?: string;
}
export interface Vorbereitet {
  titel: string;
  /** "bereit · gestern vorbereitet" */
  stand: string;
  /** Another prepared one it can be joined with (same sheet), by title. */
  verbindenMit?: string;
}

/**
 * Proposal (8. 12., concept „geführt“): below the week on Home one plain tile per Cortex (how well,
 * what is planned, from where) and what is prepared, to open or to join. The data is handed in;
 * where it comes from is still to build (Cortex state, the list of preparations).
 */
export function CortexKacheln({ cortexe, vorbereitet, onOeffnen }: { cortexe: CortexKachel[]; vorbereitet: Vorbereitet[]; onOeffnen?: (v: Vorbereitet) => void }) {
  return (
    <section className="cortex-kacheln" aria-label="Cortex und Vorbereitetes">
      <ul className="cortex-kacheln-reihe">
        {cortexe.map((c) => (
          <li key={c.name} className="cortex-kachel">
            <h3>{c.name}</h3>
            <p>{c.stand}</p>
            <p className="klein gedaempft">geplant: {c.geplant}</p>
            {c.aus && <p className="klein gedaempft">aus: {c.aus}</p>}
          </li>
        ))}
      </ul>
      {vorbereitet.length > 0 && (
        <div className="cortex-vorbereitet">
          <h3>Vorbereitet</h3>
          <ul>
            {vorbereitet.map((v) => (
              <li key={v.titel}>
                <span>{v.titel}</span> <span className="klein gedaempft">{v.stand}</span>
                <button type="button" onClick={() => onOeffnen?.(v)}>
                  Öffnen
                </button>
                {v.verbindenMit && <button type="button">mit {v.verbindenMit} verbinden</button>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Dev walk-through: the tiles with played data, only while a walk-through runs. */
export function CortexKachelnGespielt() {
  const an = useSyncExternalStore(spiel.abonniere, () => spiel.zustand() !== null);
  if (!import.meta.env.DEV || !an) return null;
  return (
    <CortexKacheln
      cortexe={[
        { name: "Optik", stand: "3 von 9 Themen sicher", geplant: "Lektion Brewster, Übung 3 (4 Aufgaben)", aus: "Skript Optik, Vorlesung 7" },
        { name: "Analysis", stand: "pausiert", geplant: "nichts diese Woche" },
        { name: "Mechanik", stand: "6 von 8 Themen sicher", geplant: "12 Karten" },
      ]}
      vorbereitet={[
        { titel: "Lektion Fresnel", stand: "bereit · gestern vorbereitet" },
        { titel: "Übung 3 · 1a", stand: "bereit", verbindenMit: "2b" },
      ]}
      onOeffnen={() => spiel.weiter()}
    />
  );
}
