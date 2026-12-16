import { useEffect, useState, useSyncExternalStore } from "react";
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
      art: "tutor-frage-antwort";
      frage: string;
      antwort: string;
      onKurzErklaeren: () => void;
      onLektionErstellen: () => void;
    }
  | {
      art: "tutor-denkt";
      titel: string;
      untertitel: string;
      /** When true, automatically steps through 1..schritte.length with a short delay so Alessio sees the live prep UI. */
      animiert?: boolean;
      bis?: number;
      schritte: DenkZeile[];
      plan?: string[];
      weiterLabel?: string;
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
 * Interactive stage inside `.hauptbereich` for live tutor-answer choices, animated step-by-step
 * tutor preparation, and the oral-exam protocol.
 */
export function WorkflowBuehne({ onWeiter }: { onWeiter?: () => void }) {
  const s = useSyncExternalStore(workflowBuehne.abonniere, workflowBuehne.zustand);
  const [animBis, setAnimBis] = useState(1);
  const [animRunde, setAnimRunde] = useState(0);
  const [noten, setNoten] = useState<Record<string, "sitzt" | "wacklig" | "nicht">>({
    "Gaußsches Gesetz (Integralform)": "sitzt",
    "Vollkugel innen (Q_ein ∝ r³)": "wacklig",
    "Potential stetig bei r = R": "nicht",
  });

  useEffect(() => {
    if (s?.art !== "tutor-denkt") return;
    if (!s.animiert) {
      setAnimBis(s.bis ?? s.schritte.length);
      return;
    }
    setAnimBis(1);
    const timers: number[] = [];
    for (let i = 2; i <= s.schritte.length; i++) {
      timers.push(window.setTimeout(() => setAnimBis(i), (i - 1) * 580));
    }
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [s, animRunde]);

  if (!s || typeof document === "undefined") return null;
  const ziel = document.querySelector<HTMLElement>(".hauptbereich");
  if (!ziel) return null;

  const schliesse = () => workflowBuehne.setze(null);

  return createPortal(
    <div className="wf-buehne-schleier" role="region" aria-label="Workflow-Schritt">
      <div className="wf-buehne-karte">
        <header className="wf-buehne-kopf">
          <span className="wf-buehne-etikett">
            {s.art === "tutor-frage-antwort"
              ? "Tutor antwortet auf deine Frage"
              : s.art === "tutor-denkt"
                ? "Tutor bereitet vor (live)"
                : "Mündliche Prüfung · Protokoll"}
          </span>
          <button type="button" className="wf-buehne-zu" aria-label="Ansicht schließen" onClick={schliesse}>
            ✕
          </button>
        </header>

        {s.art === "tutor-frage-antwort" && (
          <div className="wf-buehne-koerper">
            <div className="wf-aufgabe-vorschau">
              <strong>Du fragst im Tutor-Chat:</strong>
              <p>„{s.frage}“</p>
            </div>
            <p>{s.antwort}</p>
            <div className="wf-wahl-gitter">
              <button
                type="button"
                className="wf-wahl-karte"
                onClick={() => {
                  schliesse();
                  s.onKurzErklaeren();
                }}
              >
                <strong>▶ Kurz hier erklären (2 Kacheln)</strong>
                <span>Legt sofort 2 kompakte Erklär-Kacheln auf dein offenes Whiteboard — ohne ganze Lektion.</span>
              </button>
              <button
                type="button"
                className="wf-wahl-karte aktiv"
                onClick={() => {
                  schliesse();
                  s.onLektionErstellen();
                }}
              >
                <strong>▶ Richtige Lektion erstellen</strong>
                <span>Prüft Vorwissen, Wiederholungen &amp; Notation im Cortex und baut ein mehrspaltiges Lektions-Raster.</span>
              </button>
            </div>
          </div>
        )}

        {s.art === "tutor-denkt" && (
          <div className="wf-buehne-koerper">
            <div className="wf-denk-kopfzeile">
              <div>
                <h2>{s.titel}</h2>
                <p className="gedaempft">{s.untertitel}</p>
              </div>
              {s.animiert && (
                <button type="button" className="dev-denk-btn" onClick={() => setAnimRunde((r) => r + 1)}>
                  ↻ Nochmal abspielen
                </button>
              )}
            </div>
            <ol className="wf-denk-liste">
              {s.schritte.map((z, idx) => {
                const fertig = idx + 1 < animBis || (idx + 1 === s.schritte.length && animBis >= s.schritte.length);
                const jetzt = idx + 1 === animBis && animBis < s.schritte.length;
                const wartet = idx + 1 > animBis;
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
            {s.plan && animBis >= s.schritte.length && (
              <div className="wf-plan-kasten">
                <strong>Paket &amp; Fahrplan bereit:</strong>
                <ol>
                  {s.plan.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ol>
              </div>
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
          <span className="gedaempft">Danach bleiben diese Infos kompakt oben rechts unter „ⓘ“ — nie über dem Tutor-Chat.</span>
          {onWeiter && (
            <button type="button" className="dev-denk-btn primaer" onClick={onWeiter}>
              {s.art === "tutor-denkt" && s.weiterLabel ? s.weiterLabel : "Weiter →"}
            </button>
          )}
        </footer>
      </div>
    </div>,
    ziel,
  );
}
