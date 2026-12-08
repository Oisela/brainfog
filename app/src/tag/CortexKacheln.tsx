import { SymbolBild, type SymbolName } from "../design/SymbolBild";
import { spiel } from "../dev/spiel/spiel";
import "./cortex-kacheln.css";

export type PlanArt = "theorie" | "uebung" | "vorlesung" | "karten";
export interface PlanKachel {
  art: PlanArt;
  titel: string;
  /** What stands on the point: "3.1", "7". */
  kurz?: string;
  /** "Mi", "heute" */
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

const ART: [PlanArt, SymbolName, string][] = [
  ["vorlesung", "mikrofon", "Vorlesung"],
  ["theorie", "buch", "Theorie"],
  ["uebung", "aufgaben", "Übungsblatt"],
  ["karten", "wiederholen", "Karten"],
];
const stand = (k: PlanKachel) => (k.erledigt ? "fertig" : k.bereit ? "bereit" : k.wann === "heute" ? "heute" : "geplant");
const WORT = { fertig: "erledigt", bereit: "bereit zum Start", heute: "heute", geplant: "geplant" };

/**
 * Proposal (8. 12., concept „geführt“): one tile per Cortex. Inside it one line per kind (lecture,
 * theory, exercise sheet, cards) with its sign, and on the line each single piece as a small point
 * with its number, coloured by its state. A prepared one opens with a click. The data is handed in;
 * where it comes from is still to build (the plan per Cortex, the list of preparations).
 */
export function CortexKacheln({ cortexe, onOeffnen }: { cortexe: CortexPlan[]; onOeffnen?: (k: PlanKachel) => void }) {
  return (
    <section className="cortex-kacheln" aria-label="Geplant je Cortex">
      {cortexe.map((c) => (
        <article key={c.name} className="cortex-karte">
          <h3>{c.name}</h3>
          {c.plan.length === 0 && <p className="klein gedaempft">Nichts geplant.</p>}
          {ART.map(([art, symbol, wort]) => {
            const teile = c.plan.filter((k) => k.art === art);
            if (!teile.length) return null;
            return (
              <div key={art} className="cortex-zeile" title={wort}>
                <SymbolBild name={symbol} groesse={18} />
                <span className="cortex-art">{wort}</span>
                <span className="cortex-punkte">
                  {teile.map((k, i) => (
                    <button key={i} type="button" className="cortex-punkt" data-stand={stand(k)} title={`${k.titel} · ${WORT[stand(k)]}${k.wann && k.wann !== "heute" ? ` · ${k.wann}` : ""}`} onClick={() => onOeffnen?.(k)}>
                      {k.kurz ?? k.titel}
                    </button>
                  ))}
                </span>
              </div>
            );
          })}
        </article>
      ))}
      <p className="cortex-legende klein gedaempft">
        <i data-stand="fertig" /> erledigt <i data-stand="heute" /> heute <i data-stand="bereit" /> bereit <i data-stand="geplant" /> geplant
      </p>
    </section>
  );
}

/** Dev proposal: the tiles with played data. */
export function CortexKachelnGespielt() {
  if (!import.meta.env.DEV) return null;
  const v = (kurz: string, rest: Partial<PlanKachel> = {}): PlanKachel => ({ art: "vorlesung", titel: `Vorlesung ${kurz}`, kurz, ...rest });
  const t = (kurz: string, titel: string, rest: Partial<PlanKachel> = {}): PlanKachel => ({ art: "theorie", titel: `${kurz} ${titel}`, kurz, ...rest });
  const u = (kurz: string, rest: Partial<PlanKachel> = {}): PlanKachel => ({ art: "uebung", titel: `Blatt ${kurz}`, kurz, ...rest });
  const k = (kurz: string, rest: Partial<PlanKachel> = {}): PlanKachel => ({ art: "karten", titel: `${kurz} Karten`, kurz, ...rest });
  const ok = { erledigt: true };
  return (
    <CortexKacheln
      cortexe={[
        { name: "Optik", plan: [v("6", ok), v("7", ok), v("8", { wann: "Do" }), t("3.1", "Brechung", ok), t("3.2", "Polarisation durch Reflexion", { wann: "heute" }), t("3.3", "Fresnel-Formeln", { bereit: true }), t("3.4", "Totalreflexion", { wann: "Fr" }), u("5", ok), u("6", ok), u("7", { bereit: true }), k("12", { wann: "Fr" })] },
        { name: "Mechanik", plan: [v("9", ok), v("10", { wann: "Mi" }), t("5.1", "Drehimpuls", ok), t("5.2", "Trägheitstensor", { wann: "Do" }), u("4", ok), u("5", { wann: "Do" }), k("8", { wann: "Do" })] },
        { name: "Analysis", plan: [v("11", ok), t("7.2", "Taylor-Reihen", { wann: "Sa" }), u("8", { wann: "Sa" })] },
      ]}
      onOeffnen={(x) => (spiel.zustand() ? spiel.weiter() : window.dispatchEvent(new CustomEvent("spiel-meldung", { detail: `Hier würde „${x.titel}“ aufgehen.` })))}
    />
  );
}
