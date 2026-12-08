import { useSyncExternalStore } from "react";
import { SymbolBild, type SymbolName } from "../design/SymbolBild";
import { spiel } from "../dev/spiel/spiel";
import "./cortex-kacheln.css";

export type PlanArt = "theorie" | "uebung" | "vorlesung" | "karten";
export interface PlanKachel {
  art: PlanArt;
  titel: string;
  /** "Mi", "morgen" */
  wann?: string;
  /** Ready to start: prepared and waiting. */
  bereit?: boolean;
  erledigt?: boolean;
}
export interface CortexPlan {
  name: string;
  /** In the order it is planned. */
  plan: PlanKachel[];
}

const ART: Record<PlanArt, { symbol: SymbolName; wort: string }> = {
  theorie: { symbol: "buch", wort: "Theorie" },
  uebung: { symbol: "aufgaben", wort: "Übungsblatt" },
  vorlesung: { symbol: "mikrofon", wort: "Vorlesung" },
  karten: { symbol: "wiederholen", wort: "Karten" },
};

/**
 * Proposal (8. 12., concept „geführt“): below the week on Home, set apart from it, one row per
 * Cortex: what is planned, one after the other, as square tiles with a sign for what it is (theory,
 * exercise sheet, lecture, cards). A prepared one opens with a click. The data is handed in; where
 * it comes from is still to build (the plan per Cortex, the list of preparations).
 */
export function CortexKacheln({ cortexe, onOeffnen }: { cortexe: CortexPlan[]; onOeffnen?: (k: PlanKachel) => void }) {
  return (
    <section className="cortex-kacheln" aria-label="Geplant je Cortex">
      <h2>Geplant</h2>
      {cortexe.map((c) => (
        <div key={c.name} className="cortex-reihe">
          <h3>{c.name}</h3>
          {c.plan.length === 0 && <p className="klein gedaempft">Nichts geplant diese Woche.</p>}
          <ol>
            {c.plan.map((k, i) => (
              <li key={i}>
                <button type="button" className="cortex-kachel" data-art={k.art} data-erledigt={k.erledigt ? "" : undefined} disabled={k.erledigt} onClick={() => onOeffnen?.(k)}>
                  <SymbolBild name={ART[k.art].symbol} groesse={26} />
                  <span className="cortex-kachel-art">{ART[k.art].wort}</span>
                  <span className="cortex-kachel-titel">{k.titel}</span>
                  <span className="klein gedaempft">{k.erledigt ? "erledigt" : k.bereit ? "bereit" : (k.wann ?? "")}</span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      ))}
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
        {
          name: "Optik",
          plan: [
            { art: "vorlesung", titel: "Vorlesung 7", erledigt: true },
            { art: "theorie", titel: "Polarisation durch Reflexion", wann: "heute" },
            { art: "theorie", titel: "Fresnel-Formeln", bereit: true },
            { art: "uebung", titel: "Blatt 7 · Aufgabe 3", bereit: true },
            { art: "karten", titel: "12 Karten", wann: "Fr" },
          ],
        },
        {
          name: "Mechanik",
          plan: [
            { art: "uebung", titel: "Blatt 5", wann: "Do" },
            { art: "karten", titel: "8 Karten", wann: "Do" },
          ],
        },
        { name: "Analysis", plan: [] },
      ]}
      onOeffnen={() => spiel.weiter()}
    />
  );
}
