import { useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

export interface DenkZeile {
  id: string;
  titel: string;
  text: string;
  quelle?: string;
}

export type BuehneZustand =
  | null
  | {
      art: "lektion-input";
      modus: "wahl" | "pdf" | "frage" | "tiefe";
      einstieg?: string;
    }
  | {
      art: "tutor-denkt";
      titel: string;
      untertitel: string;
      /** How many of `schritte` are already visible & checked (1..schritte.length). */
      bis: number;
      schritte: DenkZeile[];
      plan?: string[];
    }
  | {
      art: "uebung-start";
      modus: "wahl" | "erst-aufgabe";
    }
  | {
      art: "muendlich-protokoll";
    };

let stand: BuehneZustand = null;
const hoerer = new Set<() => void>();
export const workflowBuehne = {
  setze(neu: BuehneZustand) {
    stand = neu;
    for (const h of hoerer) h();
  },
  zustand: () => stand,
  abonniere(h: () => void) {
    hoerer.add(h);
    return () => void hoerer.delete(h);
  },
};

/**
 * Interactive stage inside `.hauptbereich` for workflow steps BEFORE the whiteboard opens
 * (input choice, PDF chapter picker, depth question, live step-by-step tutor reasoning)
 * and for non-whiteboard branches (oral exam protocol).
 */
export function WorkflowBuehne({ onWeiter }: { onWeiter?: () => void }) {
  const s = useSyncExternalStore(workflowBuehne.abonniere, workflowBuehne.zustand);
  const [kapitel, setKapitel] = useState<string[]>(["3.2 Vollkugel innen & außen"]);
  const [frage, setFrage] = useState("Warum wächst das elektrische Feld innen in einer Vollkugel linear mit r?");
  const [tiefe, setTiefe] = useState<"knapp" | "normal" | "tief">("normal");
  const [uebungModus, setUebungModus] = useState<"theorie" | "direkt">("theorie");
  const [unklar, setUnklar] = useState("Gaußfläche außen klappt, aber innen weiß ich nicht, wie ich Q_ein berechne.");
  const [noten, setNoten] = useState<Record<string, "sitzt" | "wacklig" | "nicht">>({
    "Gaußsches Gesetz (Integralform)": "sitzt",
    "Vollkugel innen (Q_ein ∝ r³)": "wacklig",
    "Potential stetig bei r = R": "nicht",
  });

  if (!s || typeof document === "undefined") return null;
  const ziel = document.querySelector<HTMLElement>(".hauptbereich");
  if (!ziel) return null;

  const schliesse = () => workflowBuehne.setze(null);

  return createPortal(
    <div className="wf-buehne-schleier" role="region" aria-label="Workflow-Schritt">
      <div className="wf-buehne-karte">
        <header className="wf-buehne-kopf">
          <span className="wf-buehne-etikett">Workflow-Ansicht (A → B)</span>
          <button type="button" className="wf-buehne-zu" aria-label="Ansicht schließen" onClick={schliesse}>
            ✕
          </button>
        </header>

        {s.art === "lektion-input" && (
          <div className="wf-buehne-koerper">
            <h2>
              {s.modus === "wahl" && "Lektion oder Frage starten — was ist dein Input?"}
              {s.modus === "pdf" && "Input: PDF & Kapitel auswählen"}
              {s.modus === "frage" && "Input: Einfach eine Frage stellen"}
              {s.modus === "tiefe" && "Wie genau möchtest du es erklärt haben?"}
            </h2>
            {s.einstieg && <p className="gedaempft">{s.einstieg}</p>}

            {s.modus === "wahl" && (
              <div className="wf-wahl-gitter">
                <button type="button" className="wf-wahl-karte" onClick={() => workflowBuehne.setze({ art: "lektion-input", modus: "pdf" })}>
                  <strong>📄 PDF / Skript-Kapitel</strong>
                  <span>Wähle ein Skript und hake genau die Kapitel an, die dran sind.</span>
                </button>
                <button type="button" className="wf-wahl-karte" onClick={() => workflowBuehne.setze({ art: "lektion-input", modus: "frage" })}>
                  <strong>💬 Einfache Frage</strong>
                  <span>Tippe oder sprich deine Frage direkt — kein Kapitel-Dialog nötig.</span>
                </button>
                <button type="button" className="wf-wahl-karte" onClick={() => workflowBuehne.setze({ art: "lektion-input", modus: "tiefe" })}>
                  <strong>🧠 Thema aus Cortex</strong>
                  <span>Nächstes offenes Thema aus deinem Fach-Lernpfad übernehmen.</span>
                </button>
              </div>
            )}

            {s.modus === "pdf" && (
              <div className="wf-block">
                <p className="gedaempft">Gewähltes Hauptskript: <b>Skriptum Elektrostatik (WS 26)</b></p>
                <ul className="wf-checkliste">
                  {[
                    "3.1 Punktladung & Coulomb-Feld",
                    "3.2 Vollkugel innen & außen",
                    "3.3 Kugelschale (Hohlkugel)",
                    "3.4 Potential & Stetigkeit bei r = R",
                  ].map((k) => {
                    const an = kapitel.includes(k);
                    return (
                      <li key={k}>
                        <label>
                          <input
                            type="checkbox"
                            checked={an}
                            onChange={() =>
                              setKapitel((alt) => (alt.includes(k) ? alt.filter((x) => x !== k) : [...alt, k]))
                            }
                          />
                          <span>{k}</span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {s.modus === "frage" && (
              <div className="wf-block">
                <label className="wf-feld-label">
                  Deine Frage (Text oder Sprache):
                  <textarea className="wf-textarea" rows={3} value={frage} onChange={(e) => setFrage(e.target.value)} />
                </label>
                <p className="gedaempft">Kein PDF nötig — der Tutor ordnet die Frage selbst in den passenden Cortex ein.</p>
              </div>
            )}

            {s.modus === "tiefe" && (
              <div className="wf-wahl-gitter">
                {(
                  [
                    ["knapp", "Knapp (3–5 min)", "Nur die Kernidee + 1 kurze Verständnisfrage."],
                    ["normal", "Normal (10 min)", "Anschauung, Simulation, Rechnung Schritt für Schritt + Kurz-Check."],
                    ["tief", "Tief & prüfungsfest (20 min)", "Vollständige Herleitung, Grenzfälle (r→0, r→∞), Verwechsler + Feynman."],
                  ] as const
                ).map(([id, titel, text]) => (
                  <button
                    key={id}
                    type="button"
                    className={`wf-wahl-karte${tiefe === id ? " aktiv" : ""}`}
                    aria-pressed={tiefe === id}
                    onClick={() => setTiefe(id)}
                  >
                    <strong>{titel}</strong>
                    <span>{text}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {s.art === "tutor-denkt" && (
          <div className="wf-buehne-koerper">
            <h2>{s.titel}</h2>
            <p className="gedaempft">{s.untertitel}</p>
            <ol className="wf-denk-liste">
              {s.schritte.map((z, idx) => {
                const fertig = idx + 1 < s.bis;
                const jetzt = idx + 1 === s.bis;
                const wartet = idx + 1 > s.bis;
                return (
                  <li key={z.id} className={`wf-denk-zeile${jetzt ? " jetzt" : fertig ? " fertig" : " wartet"}`}>
                    <span className="wf-denk-status">{fertig ? "✓" : jetzt ? "●" : "○"}</span>
                    <div className="wf-denk-inhalt">
                      <strong>{z.titel}</strong>
                      {!wartet && <p>{z.text}</p>}
                      {!wartet && z.quelle && <small className="gedaempft">{z.quelle}</small>}
                    </div>
                  </li>
                );
              })}
            </ol>
            {s.plan && s.bis >= s.schritte.length && (
              <div className="wf-plan-kasten">
                <strong>Fahrplan für diese Sitzung:</strong>
                <ol>
                  {s.plan.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        )}

        {s.art === "uebung-start" && (
          <div className="wf-buehne-koerper">
            {s.modus === "wahl" ? (
              <>
                <h2>Übungsblatt 1 starten — wie willst du einsteigen?</h2>
                <p className="gedaempft">Gewähltes Blatt: <b>Elektrostatik · Blatt 1 (3 Aufgaben)</b></p>
                <div className="wf-wahl-gitter">
                  <button
                    type="button"
                    className={`wf-wahl-karte${uebungModus === "theorie" ? " aktiv" : ""}`}
                    aria-pressed={uebungModus === "theorie"}
                    onClick={() => setUebungModus("theorie")}
                  >
                    <strong>Erst Theorie (kein trockenes MC!)</strong>
                    <span>Zuerst Aufgabe lesen, kurz sagen was unklar ist → Tutor baut genau die fehlenden Theorie-Kacheln links neben das Blatt.</span>
                  </button>
                  <button
                    type="button"
                    className={`wf-wahl-karte${uebungModus === "direkt" ? " aktiv" : ""}`}
                    aria-pressed={uebungModus === "direkt"}
                    onClick={() => setUebungModus("direkt")}
                  >
                    <strong>Gleich rechnen</strong>
                    <span>Direkt aufs A4-Blatt + Lösungsblatt; Theorie-Raster links bleibt eingeklappt bis du Hilfe brauchst.</span>
                  </button>
                </div>
              </>
            ) : (
              <>
                <h2>Erst Aufgabe lesen — was weißt du schon, was ist unklar?</h2>
                <div className="wf-aufgabe-vorschau">
                  <strong>Aufgabe 1 · Homogen geladene Kugel (Radius R, Gesamtladung Q)</strong>
                  <p>a) Bestimmen Sie mit dem Gaußschen Gesetz das elektrische Feld E(r) für r &lt; R und r &gt; R.</p>
                </div>
                <label className="wf-feld-label">
                  Kurz sagen oder tippen (statt trockener MC-Fragen):
                  <textarea className="wf-textarea" rows={2} value={unklar} onChange={(e) => setUnklar(e.target.value)} />
                </label>
                <p className="gedaempft">Anhand genau dieser Antwort legt der Tutor nur die fehlende Theorie ins linke Lektions-Raster.</p>
              </>
            )}
          </div>
        )}

        {s.art === "muendlich-protokoll" && (
          <div className="wf-buehne-koerper">
            <h2>Abzweig: Mündliche Probeprüfung — Abschluss-Protokoll</h2>
            <p className="gedaempft">
              Nach dem 30-min-Gespräch schlägt der Prüfer Bewertungen vor. Du kannst jede Zeile noch direkt korrigieren, bevor sie ins Gehirn geht.
            </p>
            <table className="wf-protokoll">
              <thead>
                <tr>
                  <th>Thema / Konzept</th>
                  <th>Bewertung (korrigierbar)</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(noten).map(([thema, wert]) => (
                  <tr key={thema}>
                    <td>{thema}</td>
                    <td>
                      <span className="auswahl" role="group" aria-label={`Bewertung für ${thema}`}>
                        {(
                          [
                            ["sitzt", "Sitzt"],
                            ["wacklig", "Wacklig"],
                            ["nicht", "Sitzt nicht"],
                          ] as const
                        ).map(([id, label]) => (
                          <button
                            key={id}
                            type="button"
                            aria-pressed={wert === id}
                            onClick={() => setNoten((alt) => ({ ...alt, [thema]: id }))}
                          >
                            {label}
                          </button>
                        ))}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <footer className="wf-buehne-fuss">
          <span className="gedaempft">Klick auf „Weiter →“ geht zum nächsten Einzelschritt (oder links im Dev-Streifen direkt springen).</span>
          {onWeiter && (
            <button type="button" className="dev-denk-btn primaer" onClick={onWeiter}>
              Weiter →
            </button>
          )}
        </footer>
      </div>
    </div>,
    ziel,
  );
}
