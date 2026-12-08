import { useState } from "react";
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

const ART: Record<PlanArt, [SymbolName, string]> = {
  vorlesung: ["mikrofon", "Vorlesung"],
  theorie: ["buch", "Kapitel"],
  uebung: ["aufgaben", "Übung"],
  karten: ["wiederholen", "Wiederholen"],
};
const stand = (k: PlanKachel) => (k.erledigt ? "fertig" : k.bereit ? "bereit" : k.wann === "heute" ? "heute" : "geplant");
const WORT = { fertig: "erledigt", bereit: "bereit zum Start", heute: "heute", geplant: "geplant" };

const STAENDE = ["fertig", "heute", "bereit", "geplant"] as const;
const ZEICHEN: Record<(typeof STAENDE)[number], SymbolName> = { fertig: "haken", heute: "uhr", bereit: "haken", geplant: "uhr" };
const KURZ = { fertig: "Erledigt", heute: "Heute", bereit: "Bereit", geplant: "Geplant" };

/**
 * Proposal (8. 12. night, after his Stitch picture, "for the moment"): one card per Cortex with a
 * count and a bar, inside it its pieces in planned order as small tiles (sign and number, kind,
 * state). The chips on top filter by state. The data is handed in; where it comes from is still
 * to build.
 */
export function CortexKacheln({ cortexe, onOeffnen }: { cortexe: CortexPlan[]; onOeffnen?: (k: PlanKachel) => void }) {
  const [nur, setNur] = useState<(typeof STAENDE)[number] | null>(null);
  const alle = cortexe.flatMap((c) => c.plan);
  return (
    <section className="cortex-kacheln" aria-label="Geplant je Cortex">
      <div className="cortex-filter" role="group" aria-label="Nach Stand zeigen">
        <button type="button" aria-pressed={nur === null} onClick={() => setNur(null)}>
          Alle {alle.length}
        </button>
        {STAENDE.map((s) => (
          <button key={s} type="button" data-stand={s} aria-pressed={nur === s} onClick={() => setNur(nur === s ? null : s)}>
            <i /> {KURZ[s]} {alle.filter((k) => stand(k) === s).length}
          </button>
        ))}
      </div>
      <div className="cortex-spalten">
        {cortexe.map((c) => {
          const fertig = c.plan.filter((k) => k.erledigt).length;
          return (
            <article key={c.name} className="cortex-karte">
              <h3>
                {c.name}{" "}
                <small>
                  {fertig}/{c.plan.length}
                </small>
              </h3>
              <progress value={fertig} max={c.plan.length || 1} aria-label={`${fertig} von ${c.plan.length} erledigt`} />
              {c.plan.length === 0 && <p className="klein gedaempft">Nichts geplant.</p>}
              <ol className="cortex-teile">
                {c.plan
                  .filter((k) => !nur || stand(k) === nur)
                  .map((k, i) => (
                    <li key={i}>
                      <button type="button" className="cortex-teil" data-stand={stand(k)} title={`${k.titel} · ${WORT[stand(k)]}${k.wann && k.wann !== "heute" ? ` · ${k.wann}` : ""}`} onClick={() => onOeffnen?.(k)}>
                        <b>
                          <SymbolBild name={ART[k.art][0]} groesse={15} /> {k.kurz ?? k.titel}
                        </b>
                        <span>{ART[k.art][1]}</span>
                        <em>
                          <SymbolBild name={ZEICHEN[stand(k)]} groesse={11} /> {KURZ[stand(k)]}
                        </em>
                      </button>
                    </li>
                  ))}
              </ol>
            </article>
          );
        })}
      </div>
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
        { name: "Optik", plan: [v("6", ok), t("3.1", "Brechung", ok), u("5", ok), v("7", ok), t("3.2", "Polarisation durch Reflexion", { wann: "heute" }), u("6", ok), t("3.3", "Fresnel-Formeln", { bereit: true }), u("7", { bereit: true }), v("8", { wann: "Do" }), t("3.4", "Totalreflexion", { wann: "Fr" }), k("12", { wann: "Fr" })] },
        { name: "Mechanik", plan: [v("9", ok), t("5.1", "Drehimpuls", ok), u("4", ok), v("10", { wann: "Mi" }), t("5.2", "Trägheitstensor", { wann: "Do" }), u("5", { wann: "Do" }), k("8", { wann: "Do" })] },
        { name: "Analysis", plan: [v("11", ok), t("7.2", "Taylor-Reihen", { wann: "Sa" }), u("8", { wann: "Sa" })] },
      ]}
      onOeffnen={(x) => (spiel.zustand() ? spiel.weiter() : window.dispatchEvent(new CustomEvent("spiel-meldung", { detail: `Hier würde „${x.titel}“ aufgehen.` })))}
    />
  );
}
